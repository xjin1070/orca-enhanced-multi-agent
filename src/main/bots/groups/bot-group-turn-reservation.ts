import {
  botGroupContext,
  type BotGroup,
  type BotGroupMessage,
  type BotGroupTurn
} from '../../../shared/bots/groups/bot-group'
import type { Bot } from '../../../shared/bot-types'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { completedGroupReplies } from './bot-group-completed-replies'
import type { BotGroupRuntime } from './bot-group-runtime'
import { collectRemoteAnswers } from './bot-group-remote-answers'
import { backfillTeamMessageEvents } from '../../runtime/orchestration/db/bot-groups/team-events-backfill'
import type { OrchestrationDb } from '../../runtime/orchestration/db/orchestration-db'
import type { TeamMemberBatch, TeamMemberCursor } from '../../../shared/bots/team-context-types'

export type TeamContextRoomMember = { memberId: string; botId: string }
export type BaselineNotice = { kind: 'legacy-migration' | 'new-seat' | 'v0-resume'; seq: number }
type BaselineSource = 'fresh-zero' | 'new-seat' | 'legacy-migration' | 'adopted'
type Db = Pick<OrchestrationDb, 'db'>
type Mode = 'v0' | 'v1'

// Additive gateway state: mode windows and baseline provenance only, never message content.
const MODE_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS team_context_room_modes (group_id TEXT NOT NULL, room_id TEXT NOT NULL DEFAULT '', legacy_origin INTEGER NOT NULL DEFAULT 0 CHECK(legacy_origin IN (0,1)), v1_initialized INTEGER NOT NULL DEFAULT 0 CHECK(v1_initialized IN (0,1)), PRIMARY KEY (group_id, room_id));
CREATE TABLE IF NOT EXISTS team_context_seat_modes (group_id TEXT NOT NULL, member_id TEXT NOT NULL, last_mode TEXT NOT NULL CHECK(last_mode IN ('v0','v1')), baseline_source TEXT NOT NULL CHECK(baseline_source IN ('fresh-zero','new-seat','legacy-migration','adopted')), resume_seq INTEGER CHECK(resume_seq IS NULL OR resume_seq >= 0), PRIMARY KEY (group_id, member_id));
`

/** Idempotent lazy creation keeps existing orchestration databases migration-free. */
export function ensureTeamContextModeTables(db: Db): void {
  db.db.exec(MODE_TABLES_SQL)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function readRow(db: Db, sql: string, ...p: (string | number)[]): Record<string, unknown> | null {
  const row: unknown = db.db.prepare(sql).get(...p)
  return isRecord(row) ? row : null
}

function baselineSourceOf(value: unknown): BaselineSource | null {
  return value === 'fresh-zero' ||
    value === 'new-seat' ||
    value === 'legacy-migration' ||
    value === 'adopted'
    ? value
    : null
}

const PUT_SEAT_SQL =
  'INSERT INTO team_context_seat_modes(group_id, member_id, last_mode, baseline_source, resume_seq) VALUES (?, ?, ?, ?, NULL)'
function putSeat(db: Db, g: string, m: string, mode: Mode, source: BaselineSource): void {
  db.db.prepare(PUT_SEAT_SQL).run(g, m, mode, source)
}

function ensureSeatCursor(
  db: OrchestrationDb,
  groupId: string,
  roomId: string,
  seat: TeamContextRoomMember,
  baselineSeq: number,
  now: number
): TeamMemberCursor {
  return db.ensureTeamMemberCursor({
    groupId,
    memberId: seat.memberId,
    botId: seat.botId,
    roomId,
    migrationBaselineSeq: baselineSeq,
    now
  })
}

const SEAT_ROW_SQL =
  'SELECT last_mode, baseline_source, resume_seq FROM team_context_seat_modes WHERE group_id = ? AND member_id = ?'
const ROOM_ROW_SQL =
  'SELECT legacy_origin, v1_initialized FROM team_context_room_modes WHERE group_id = ? AND room_id = ?'
const INSERT_ROOM_SQL =
  'INSERT OR IGNORE INTO team_context_room_modes(group_id, room_id, legacy_origin, v1_initialized) VALUES (?, ?, ?, 0)'
const INIT_ROOM_SQL =
  'UPDATE team_context_room_modes SET v1_initialized = 1 WHERE group_id = ? AND room_id = ?'
const RESUME_SEAT_SQL =
  "UPDATE team_context_seat_modes SET last_mode = 'v1', resume_seq = ? WHERE group_id = ? AND member_id = ?"
const PAUSED_SEATS_SQL =
  "SELECT s.member_id FROM team_context_seat_modes s JOIN team_member_cursors c ON c.group_id = s.group_id AND c.member_id = s.member_id WHERE s.group_id = ? AND c.room_id = ? AND s.last_mode = 'v0'"

const ROOM_V0_SQL = `INSERT INTO team_context_room_modes(group_id, room_id, legacy_origin, v1_initialized) VALUES (?, ?, 1, 0) ON CONFLICT(group_id, room_id) DO UPDATE SET legacy_origin = 1`
const SEAT_V0_SQL =
  "INSERT INTO team_context_seat_modes(group_id, member_id, last_mode, baseline_source, resume_seq) VALUES (?, ?, 'v0', 'adopted', NULL) ON CONFLICT(group_id, member_id) DO UPDATE SET last_mode = 'v0'"

/** V0 reservation or mailbox preparation: mark the room legacy and any existing V1 seat interrupted. */
export function observeLegacyTeamContextSeat(
  db: OrchestrationDb,
  groupId: string,
  memberId: string,
  botId: string,
  roomId: string
): void {
  ensureTeamContextModeTables(db)
  db.db.prepare(ROOM_V0_SQL).run(groupId, roomId)
  const cursor = db.getTeamMemberCursor(groupId, memberId)
  if (!cursor || cursor.botId !== botId || cursor.roomId !== roomId) {
    return
  }
  db.db.prepare(SEAT_V0_SQL).run(groupId, memberId)
}

/**
 * Freeze one V1 wake after making its baseline explicit; prepareTeamMemberBatch/ack stay unchanged.
 * First V1 activation initializes all current seats of a room once: a room with V0 origin or fresh
 * legacy backfill starts at its latest visible seq; a new thread at its latest visible seq; only a
 * native-V1 original room with no legacy origin starts at 0. V1 -> V0 -> V1 moves seats actually
 * served by V0 to the latest visible seq when V1 returns, so the V0 window is not replayed. All
 * steps are idempotent; existing cursors are never moved during first activation.
 */
export function prepareTeamContextBatch(
  db: OrchestrationDb,
  input: {
    operationId: string
    groupId: string
    memberId: string
    botId: string
    roomId: string
    now: number
    legacyBackfill?: boolean
    roomMembers?: readonly TeamContextRoomMember[]
  }
): { batch: TeamMemberBatch; contextText: string; baseline: BaselineNotice | null } {
  ensureTeamContextModeTables(db)
  const { groupId, roomId, memberId, botId, now } = input
  const legacyBackfill = input.legacyBackfill === true
  // Backfill is group-wide; it only marks the original room as legacy, never a fresh thread room.
  let room = readRow(db, ROOM_ROW_SQL, groupId, roomId)
  if (!room) {
    const legacy = legacyBackfill && roomId === '' ? 1 : 0
    db.db.prepare(INSERT_ROOM_SQL).run(groupId, roomId, legacy)
    room = { legacy_origin: legacy, v1_initialized: 0 }
  }
  const seats = new Map<string, TeamContextRoomMember>()
  for (const seat of input.roomMembers ?? []) {
    seats.set(seat.memberId, seat)
  }
  seats.set(memberId, { memberId, botId })
  if (Number(room.v1_initialized) !== 1) {
    const legacy = Number(room.legacy_origin) === 1 || (legacyBackfill && roomId === '')
    const source: BaselineSource = legacy
      ? 'legacy-migration'
      : roomId !== ''
        ? 'new-seat'
        : 'fresh-zero'
    const baselineSeq = source === 'fresh-zero' ? 0 : db.latestVisibleTeamEventSeq(groupId, roomId)
    for (const seat of seats.values()) {
      const existing = db.getTeamMemberCursor(groupId, seat.memberId)
      if (existing) {
        if (!readRow(db, SEAT_ROW_SQL, groupId, seat.memberId)) {
          putSeat(db, groupId, seat.memberId, 'v1', 'adopted')
        }
        continue
      }
      ensureSeatCursor(db, groupId, roomId, seat, baselineSeq, now)
      putSeat(db, groupId, seat.memberId, 'v1', source)
    }
    db.db.prepare(INIT_ROOM_SQL).run(groupId, roomId)
  }
  // Resuming at the instant V1 returns also covers the last V0 trigger, appended after V0 reserved.
  const paused: unknown[] = db.db.prepare(PAUSED_SEATS_SQL).all(groupId, roomId)
  if (paused.length > 0) {
    const resumeSeq = db.latestVisibleTeamEventSeq(groupId, roomId)
    for (const row of paused) {
      if (typeof row !== 'object' || row === null || !('member_id' in row)) {
        continue
      }
      const seatId = String(row.member_id)
      if (!db.getTeamMemberCursor(groupId, seatId)) {
        continue
      }
      const resumed = db.ackTeamMemberCursor(groupId, seatId, resumeSeq, now)
      db.db.prepare(RESUME_SEAT_SQL).run(resumed.ackedSeq, groupId, seatId)
    }
  }
  let cursor = db.getTeamMemberCursor(groupId, memberId)
  if (!cursor) {
    const baselineSeq = db.latestVisibleTeamEventSeq(groupId, roomId)
    cursor = ensureSeatCursor(db, groupId, roomId, { memberId, botId }, baselineSeq, now)
    putSeat(db, groupId, memberId, 'v1', 'new-seat')
  } else if (cursor.botId !== botId || cursor.roomId !== roomId) {
    throw new Error('The team member cursor belongs to another bot or room.')
  } else if (!readRow(db, SEAT_ROW_SQL, groupId, memberId)) {
    putSeat(db, groupId, memberId, 'v1', 'adopted')
  }
  const batch = db.prepareTeamMemberBatch({
    operationId: input.operationId,
    groupId,
    memberId,
    now
  })
  const notice = baselineNoticeFor(batch, cursor, readRow(db, SEAT_ROW_SQL, groupId, memberId))
  return { batch, contextText: decorateTeamContext(batch.contextText, notice), baseline: notice }
}

function baselineNoticeFor(
  batch: TeamMemberBatch,
  cursor: TeamMemberCursor | null,
  seat: Record<string, unknown> | null
): BaselineNotice | null {
  if (!cursor || !seat) {
    return null
  }
  // Only the first batch frozen at an empty baseline range carries the boundary note; if its
  // trigger ack is delayed, later batches hold real events and must not look like a baseline summary.
  const resumeSeq = seat.resume_seq === null ? null : Number(seat.resume_seq)
  if (
    String(seat.last_mode) === 'v1' &&
    resumeSeq !== null &&
    batch.fromSeq === resumeSeq + 1 &&
    batch.throughSeq === resumeSeq
  ) {
    return { kind: 'v0-resume', seq: resumeSeq }
  }
  const source = baselineSourceOf(seat.baseline_source)
  if (
    source !== null &&
    source !== 'fresh-zero' &&
    source !== 'adopted' &&
    batch.fromSeq === cursor.migrationBaselineSeq + 1 &&
    batch.throughSeq === cursor.migrationBaselineSeq
  ) {
    return { kind: source, seq: cursor.migrationBaselineSeq }
  }
  return null
}

function baselineNoticeBlock(notice: BaselineNotice): string {
  const text =
    notice.kind === 'legacy-migration'
      ? `Team context V1 starts for this seat on a room that already had legacy activity at seq ${notice.seq}. Events at or before that seq belong to legacy history and are not delivered as V1 unread backlog. This boundary note is not a snapshot of existing tasks, files or decisions.`
      : notice.kind === 'v0-resume'
        ? `Team context V1 resumed for this seat at seq ${notice.seq} after legacy V0 turns. Events at or before that seq belong to the legacy window and are not replayed as V1 unread. Incremental V1 delivery starts after that seq.`
        : `This is a new seat baseline at seq ${notice.seq}. Visible events at or before that seq predate this seat; they are not replayed or claimed as read by it. Only events after that seq are delivered as unread. This boundary note is not a snapshot of existing tasks, files or decisions.`
  return `<team_baseline kind="${notice.kind}" baseline_seq="${notice.seq}">${text}</team_baseline>`
}

function decorateTeamContext(contextText: string, notice: BaselineNotice | null): string {
  const suffix = '</team_context>'
  const trimmed = contextText.trimEnd()
  if (!notice || !trimmed.endsWith(suffix)) {
    return contextText
  }
  const before = trimmed.slice(0, trimmed.length - suffix.length).replace(/\n?$/, '\n')
  return `${before}${baselineNoticeBlock(notice)}\n${suffix}${contextText.slice(trimmed.length)}`
}

/** One turn per bot in `botIds` that is a member, each with the room history its session has not
 *  seen (remote members' answers included), owed until native admission; and that history. */
export async function reserveGroupTurns(
  groups: BotGroupRuntime,
  group: BotGroup,
  threadId: string | undefined,
  bots: readonly Bot[],
  botIds: readonly string[],
  /** A turn's own operation id, such as an automation run's derived message id. */
  operationIdOf: (botId: string) => string | undefined = () => undefined,
  isCurrent: () => boolean = () => true
): Promise<{
  turns: BotGroupTurn[]
  contexts: Map<string, string>
  history: BotGroupMessage[]
  completed: Awaited<ReturnType<typeof completedGroupReplies>>
}> {
  const useTeamContext = process.env.ORCA_TEAM_CONTEXT_V1 === '1'
  const existingDb = groups.runtime.getExistingOrchestrationDbForReceipts?.() ?? null
  const teamDb = useTeamContext ? existingDb : null
  const legacyBackfill =
    teamDb !== null && backfillTeamMessageEvents(teamDb, { groupId: group.id }).created > 0
  const roomMembers = group.members.map((m) => ({ memberId: m.sessionId, botId: m.botId }))
  const page = groups.store.roomMessages(group.id, threadId, 40)
  const neverReached = new Set<string>()
  const completed = await completedGroupReplies(
    groups,
    page,
    { groupId: group.id, threadId },
    isCurrent,
    neverReached
  )
  const contexts = new Map<string, string>()
  if (!isCurrent()) {
    return { turns: [], contexts, history: [], completed }
  }
  // Remote answers are merged after that read, so one that arrived during it is in this context.
  const history = collectRemoteAnswers(groups, page)
  const turns = botIds.flatMap((botId) => {
    const bot = bots.find((bot) => bot.id === botId)
    const member = group.members.find((member) => member.botId === botId)
    if (!bot || !member || member.paused === true) {
      return []
    }
    const operationId = operationIdOf(botId) ?? mintAgentSessionOperationId(Date.now())
    const roomId = threadId ?? ''
    if (teamDb) {
      const prepared = prepareTeamContextBatch(teamDb, {
        operationId,
        groupId: group.id,
        memberId: member.sessionId,
        botId,
        roomId,
        now: Date.now(),
        legacyBackfill,
        roomMembers
      })
      contexts.set(operationId, prepared.contextText)
    } else {
      if (existingDb) {
        observeLegacyTeamContextSeat(existingDb, group.id, member.sessionId, botId, roomId)
      }
      contexts.set(operationId, botGroupContext(history, completed, member, neverReached))
    }
    const { name: botName, avatar, avatarColor, avatarOutfit, agent } = bot
    return [
      {
        operationId,
        botId,
        botName,
        avatar,
        ...(avatarColor ? { avatarColor } : {}),
        ...(avatarOutfit ? { avatarOutfit } : {}),
        agent,
        sessionId: member.sessionId
      }
    ]
  })
  return { turns, contexts, history, completed }
}
