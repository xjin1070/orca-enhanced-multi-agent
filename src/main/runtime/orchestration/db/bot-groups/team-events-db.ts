import { randomUUID } from 'node:crypto'
import type { OrchestrationDbConnection } from '../orchestration-db'
import { hydrateTeamContext } from '../../../../../shared/bots/team-context-hydration'
import { redactTeamPaths } from '../../../../../shared/bots/team-context-redaction'
import {
  readTeamContextOriginals,
  type TeamContextOriginalPage,
  type TeamContextOriginalRequest
} from '../../../../../shared/bots/team-context-reader'
import type {
  TeamContextSummary,
  TeamEvent,
  TeamEventActor,
  TeamEventInput,
  TeamEventKind,
  TeamMemberBatch,
  TeamMemberBatchState,
  TeamMemberCursor
} from '../../../../../shared/bots/team-context-types'

export class TeamEventConflictError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TeamEventConflictError'
  }
}

export function ensureTeamContextTables(this: Pick<OrchestrationDbConnection, 'db'>): void {
  this.db.exec(`
    CREATE TABLE IF NOT EXISTS team_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id TEXT NOT NULL UNIQUE,
      group_id TEXT NOT NULL,
      room_id TEXT,
      kind TEXT NOT NULL,
      actor_kind TEXT NOT NULL,
      actor_id TEXT,
      actor_name TEXT,
      operation_id TEXT,
      entity_kind TEXT,
      entity_id TEXT,
      entity_revision INTEGER,
      causation_event_id TEXT,
      payload_version INTEGER NOT NULL DEFAULT 1,
      payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
      source_kind TEXT NOT NULL,
      source_key TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE(source_kind, source_key)
    );
    CREATE INDEX IF NOT EXISTS team_events_scope_seq ON team_events(group_id, seq);
    CREATE INDEX IF NOT EXISTS team_events_room_seq ON team_events(group_id, room_id, seq);
    CREATE INDEX IF NOT EXISTS team_events_entity ON team_events(group_id, entity_kind, entity_id, entity_revision);
    CREATE TABLE IF NOT EXISTS team_member_cursors (
      group_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      room_id TEXT NOT NULL DEFAULT '',
      acked_seq INTEGER NOT NULL DEFAULT 0 CHECK(acked_seq >= 0),
      migration_baseline_seq INTEGER NOT NULL DEFAULT 0 CHECK(migration_baseline_seq >= 0),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (group_id, member_id)
    );
    CREATE TABLE IF NOT EXISTS team_member_batches (
      operation_id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      from_seq INTEGER NOT NULL,
      through_seq INTEGER NOT NULL,
      summary_through_seq INTEGER NOT NULL DEFAULT 0,
      context_text TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('prepared','admitted','completed','failed','abandoned')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      CHECK(from_seq >= 1),
      CHECK(through_seq >= from_seq - 1),
      CHECK(summary_through_seq >= from_seq - 1 AND summary_through_seq <= through_seq)
    );
    CREATE INDEX IF NOT EXISTS team_member_batches_member ON team_member_batches(group_id, member_id, created_at);
    CREATE TABLE IF NOT EXISTS team_context_summaries (
      group_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      from_seq INTEGER NOT NULL,
      through_seq INTEGER NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      covered_count INTEGER NOT NULL,
      summary TEXT NOT NULL,
      generator TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (group_id, member_id, from_seq, through_seq, revision),
      CHECK(from_seq >= 1),
      CHECK(through_seq >= from_seq)
    );
  `)
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']'
  if (value && typeof value === 'object') {
    return (
      '{' +
      Object.keys(value as Record<string, unknown>)
        .sort()
        .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
        .map(
          (key) =>
            JSON.stringify(key) + ':' + canonicalJson((value as Record<string, unknown>)[key])
        )
        .join(',') +
      '}'
    )
  }
  return JSON.stringify(value)
}

type Row = Record<string, unknown>
const text = (v: unknown): string | undefined =>
  v === null || v === undefined ? undefined : String(v)
const num = (v: unknown): number | undefined =>
  v === null || v === undefined ? undefined : Number(v)

function rowToEvent(row: Row): TeamEvent {
  const actor: TeamEventActor = { kind: String(row.actor_kind) as TeamEventActor['kind'] }
  const actorId = text(row.actor_id)
  const actorName = text(row.actor_name)
  if (actorId !== undefined) actor.id = actorId
  if (actorName !== undefined) actor.name = actorName
  return {
    seq: Number(row.seq),
    eventId: String(row.event_id),
    groupId: String(row.group_id),
    roomId: row.room_id === null ? null : String(row.room_id),
    kind: String(row.kind) as TeamEventKind,
    actor,
    ...(text(row.operation_id) !== undefined ? { operationId: text(row.operation_id) } : {}),
    ...(text(row.entity_kind) !== undefined ? { entityKind: text(row.entity_kind) } : {}),
    ...(text(row.entity_id) !== undefined ? { entityId: text(row.entity_id) } : {}),
    ...(num(row.entity_revision) !== undefined ? { entityRevision: num(row.entity_revision) } : {}),
    ...(text(row.causation_event_id) !== undefined
      ? { causationEventId: text(row.causation_event_id) }
      : {}),
    payloadVersion: Number(row.payload_version),
    payload: JSON.parse(String(row.payload_json)),
    sourceKind: String(row.source_kind),
    sourceKey: String(row.source_key),
    createdAt: Number(row.created_at)
  }
}

function eventFromSource(
  this: Pick<OrchestrationDbConnection, 'db'>,
  sourceKind: string,
  sourceKey: string
): TeamEvent | null {
  const row = this.db
    .prepare('SELECT * FROM team_events WHERE source_kind = ? AND source_key = ?')
    .get(sourceKind, sourceKey) as Row | undefined
  return row ? rowToEvent(row) : null
}

/** Append once. A retry with the same eventId/kind/payload returns the original row and its original seq. */
export function appendTeamEvent(
  this: Pick<OrchestrationDbConnection, 'db'>,
  input: TeamEventInput
): { event: TeamEvent; created: boolean } {
  ensureTeamContextTables.call(this)
  const eventId = input.eventId ?? randomUUID()
  const payloadVersion = input.payloadVersion ?? 1
  // New public events never persist raw machine paths; compare and insert the same redacted payload for idempotency.
  const payload = redactTeamPaths(input.payload)
  const existing = eventFromSource.call(this, input.sourceKind, input.sourceKey)
  if (existing) {
    if (
      (input.eventId !== undefined && existing.eventId !== input.eventId) ||
      existing.kind !== input.kind ||
      canonicalJson(redactTeamPaths(existing.payload)) !== canonicalJson(payload)
    ) {
      throw new TeamEventConflictError(
        'This source key is already recorded with different event content.'
      )
    }
    return { event: existing, created: false }
  }
  this.db.exec('SAVEPOINT team_event_append')
  try {
    this.db
      .prepare(`INSERT INTO team_events(event_id,group_id,room_id,kind,actor_kind,actor_id,actor_name,operation_id,entity_kind,entity_id,entity_revision,causation_event_id,payload_version,payload_json,source_kind,source_key,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run(
        eventId,
        input.groupId,
        input.roomId,
        input.kind,
        input.actor.kind,
        input.actor.id ?? null,
        input.actor.name ?? null,
        input.operationId ?? null,
        input.entityKind ?? null,
        input.entityId ?? null,
        input.entityRevision ?? null,
        input.causationEventId ?? null,
        payloadVersion,
        JSON.stringify(payload),
        input.sourceKind,
        input.sourceKey,
        input.createdAt
      )
    const stored = eventFromSource.call(this, input.sourceKind, input.sourceKey)
    if (!stored) throw new Error('Team event was not stored.')
    this.db.exec('RELEASE team_event_append')
    return { event: stored, created: true }
  } catch (error) {
    this.db.exec('ROLLBACK TO team_event_append')
    this.db.exec('RELEASE team_event_append')
    throw error
  }
}

/** Read a lossless, ordered range. With a member room, only group-wide (NULL) and that room's events are visible. */
export function listTeamEvents(
  this: Pick<OrchestrationDbConnection, 'db'>,
  groupId: string,
  options: { afterSeq?: number; throughSeq?: number; roomId?: string; limit?: number } = {}
): TeamEvent[] {
  ensureTeamContextTables.call(this)
  const after = options.afterSeq ?? 0
  const through = options.throughSeq ?? Number.MAX_SAFE_INTEGER
  const limit = options.limit ?? -1
  const rows =
    options.roomId === undefined
      ? this.db
          .prepare(
            'SELECT * FROM team_events WHERE group_id = ? AND seq > ? AND seq <= ? ORDER BY seq LIMIT ?'
          )
          .all(groupId, after, through, limit)
      : this.db
          .prepare(
            'SELECT * FROM team_events WHERE group_id = ? AND seq > ? AND seq <= ? AND (room_id IS NULL OR room_id = ?) ORDER BY seq LIMIT ?'
          )
          .all(groupId, after, through, options.roomId, limit)
  return (rows as Row[]).map(rowToEvent)
}

/** Stable source lookup used to account for a trigger delivered alongside the frozen batch. */
export function teamEventSeqForSource(
  this: Pick<OrchestrationDbConnection, 'db'>,
  sourceKind: string,
  sourceKey: string
): number | null {
  const row = this.db
    .prepare('SELECT seq FROM team_events WHERE source_kind = ? AND source_key = ?')
    .get(sourceKind, sourceKey) as { seq?: number } | undefined
  return row?.seq === undefined ? null : Number(row.seq)
}

export function latestVisibleTeamEventSeq(
  this: Pick<OrchestrationDbConnection, 'db'>,
  groupId: string,
  roomId: string
): number {
  ensureTeamContextTables.call(this)
  const row = this.db
    .prepare(
      'SELECT coalesce(max(seq),0) AS seq FROM team_events WHERE group_id = ? AND (room_id IS NULL OR room_id = ?)'
    )
    .get(groupId, roomId) as Row
  return Number(row.seq)
}

export function ensureTeamMemberCursor(
  this: Pick<OrchestrationDbConnection, 'db'>,
  input: {
    groupId: string
    memberId: string
    botId: string
    roomId?: string
    migrationBaselineSeq?: number
    now: number
  }
): TeamMemberCursor {
  ensureTeamContextTables.call(this)
  this.db
    .prepare(`INSERT OR IGNORE INTO team_member_cursors(group_id,member_id,bot_id,room_id,acked_seq,migration_baseline_seq,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?)`)
    .run(
      input.groupId,
      input.memberId,
      input.botId,
      input.roomId ?? '',
      input.migrationBaselineSeq ?? 0,
      input.migrationBaselineSeq ?? 0,
      input.now,
      input.now
    )
  const cursor = getTeamMemberCursor.call(this, input.groupId, input.memberId)
  if (!cursor) throw new Error('Team member cursor was not stored.')
  return cursor
}

export function getTeamMemberCursor(
  this: Pick<OrchestrationDbConnection, 'db'>,
  groupId: string,
  memberId: string
): TeamMemberCursor | null {
  ensureTeamContextTables.call(this)
  const row = this.db
    .prepare('SELECT * FROM team_member_cursors WHERE group_id = ? AND member_id = ?')
    .get(groupId, memberId) as Row | undefined
  return row
    ? {
        groupId: String(row.group_id),
        memberId: String(row.member_id),
        botId: String(row.bot_id),
        roomId: String(row.room_id),
        ackedSeq: Number(row.acked_seq),
        migrationBaselineSeq: Number(row.migration_baseline_seq),
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at)
      }
    : null
}

/** Successful consumption only. A late duplicate ack is harmless and can never move a cursor backwards. */
export function ackTeamMemberCursor(
  this: Pick<OrchestrationDbConnection, 'db'>,
  groupId: string,
  memberId: string,
  throughSeq: number,
  now: number
): TeamMemberCursor {
  if (!Number.isSafeInteger(throughSeq) || throughSeq < 0)
    throw new Error('Ack sequence must be a non-negative safe integer.')
  const result = this.db
    .prepare(
      'UPDATE team_member_cursors SET acked_seq = max(acked_seq, ?), updated_at = ? WHERE group_id = ? AND member_id = ?'
    )
    .run(throughSeq, now, groupId, memberId)
  if (Number(result.changes) === 0) throw new Error('No team member cursor exists for this seat.')
  const cursor = getTeamMemberCursor.call(this, groupId, memberId)
  if (!cursor) throw new Error('Team member cursor disappeared.')
  return cursor
}

export function freezeTeamMemberBatch(
  this: Pick<OrchestrationDbConnection, 'db'>,
  input: Omit<TeamMemberBatch, 'state' | 'createdAt' | 'updatedAt'> & { now: number }
): TeamMemberBatch {
  ensureTeamContextTables.call(this)
  const existing = getTeamMemberBatch.call(this, input.operationId)
  if (existing) {
    if (
      existing.groupId !== input.groupId ||
      existing.memberId !== input.memberId ||
      existing.fromSeq !== input.fromSeq ||
      existing.throughSeq !== input.throughSeq ||
      existing.summaryThroughSeq !== input.summaryThroughSeq ||
      existing.contextText !== input.contextText
    ) {
      throw new TeamEventConflictError('This wake already froze a different context batch.')
    }
    return existing
  }
  this.db
    .prepare(`INSERT INTO team_member_batches(operation_id,group_id,member_id,from_seq,through_seq,summary_through_seq,context_text,state,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?, 'prepared', ?, ?)`)
    .run(
      input.operationId,
      input.groupId,
      input.memberId,
      input.fromSeq,
      input.throughSeq,
      input.summaryThroughSeq,
      input.contextText,
      input.now,
      input.now
    )
  const stored = getTeamMemberBatch.call(this, input.operationId)
  if (!stored) throw new Error('Team batch was not stored.')
  return stored
}

export function getTeamMemberBatch(
  this: Pick<OrchestrationDbConnection, 'db'>,
  operationId: string
): TeamMemberBatch | null {
  ensureTeamContextTables.call(this)
  const row = this.db
    .prepare('SELECT * FROM team_member_batches WHERE operation_id = ?')
    .get(operationId) as Row | undefined
  return row
    ? {
        operationId: String(row.operation_id),
        groupId: String(row.group_id),
        memberId: String(row.member_id),
        fromSeq: Number(row.from_seq),
        throughSeq: Number(row.through_seq),
        summaryThroughSeq: Number(row.summary_through_seq),
        contextText: String(row.context_text),
        state: String(row.state) as TeamMemberBatchState,
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at)
      }
    : null
}

const BATCH_TRANSITIONS: Record<TeamMemberBatchState, readonly TeamMemberBatchState[]> = {
  prepared: ['admitted', 'failed', 'abandoned'],
  admitted: ['completed', 'failed', 'abandoned'],
  completed: [],
  failed: [],
  abandoned: []
}

/** Admission is not consumption. Only this explicit completed transition permits a later cursor ack. */
export function setTeamMemberBatchState(
  this: Pick<OrchestrationDbConnection, 'db'>,
  operationId: string,
  state: Exclude<TeamMemberBatchState, 'prepared'>,
  now: number
): TeamMemberBatch {
  const batch = getTeamMemberBatch.call(this, operationId)
  if (!batch) throw new Error('No team batch exists for this wake.')
  if (batch.state === state) return batch
  if (!BATCH_TRANSITIONS[batch.state].includes(state))
    throw new TeamEventConflictError(`A team batch cannot move from ${batch.state} to ${state}.`)
  this.db
    .prepare('UPDATE team_member_batches SET state = ?, updated_at = ? WHERE operation_id = ?')
    .run(state, now, operationId)
  return getTeamMemberBatch.call(this, operationId)!
}

/**
 * Record why an operation ended without consuming its batch. Only the exact owning seat/group can
 * terminate a prepared or admitted batch. Terminal states are final: a later success for the same
 * operation never acknowledges it, and a retry must use a new operationId from the unconsumed cursor.
 * Already completed batches and another terminal verdict stay untouched; repeating is idempotent.
 */
export function terminateUnconsumedTeamMemberBatch(
  this: Pick<OrchestrationDbConnection, 'db'>,
  input: {
    operationId: string
    groupId: string
    memberId: string
    state: 'failed' | 'abandoned'
    now: number
  }
): TeamMemberBatch | null {
  const batch = getTeamMemberBatch.call(this, input.operationId)
  if (!batch || batch.groupId !== input.groupId || batch.memberId !== input.memberId) return null
  if (batch.state === 'completed' || batch.state === 'failed' || batch.state === 'abandoned') {
    return batch
  }
  this.db
    .prepare(
      "UPDATE team_member_batches SET state = ?, updated_at = ? WHERE operation_id = ? AND group_id = ? AND member_id = ? AND state IN ('prepared','admitted')"
    )
    .run(input.state, input.now, input.operationId, input.groupId, input.memberId)
  return getTeamMemberBatch.call(this, input.operationId)
}

/**
 * Atomically abandon outstanding batches for one group, narrowed by member and/or operation ids.
 * Every supplied scope is required to match. Completed batches, other seats, other operations and
 * cursors are never touched; a new operation still prepares from the same unconsumed cursor.
 */
export function abandonTeamMemberBatches(
  this: Pick<OrchestrationDbConnection, 'db'>,
  input: {
    groupId: string
    memberIds?: readonly string[]
    operationIds?: readonly string[]
    now: number
  }
): number {
  const memberIds = [...new Set(input.memberIds ?? [])]
  const operationIds = [...new Set(input.operationIds ?? [])]
  if (memberIds.length === 0 && operationIds.length === 0) return 0
  ensureTeamContextTables.call(this)
  const where = ['group_id = ?', "state IN ('prepared','admitted')"]
  const params: (number | string)[] = [input.now, input.groupId]
  if (memberIds.length > 0) {
    where.push(`member_id IN (${memberIds.map(() => '?').join(',')})`)
    params.push(...memberIds)
  }
  if (operationIds.length > 0) {
    where.push(`operation_id IN (${operationIds.map(() => '?').join(',')})`)
    params.push(...operationIds)
  }
  const result = this.db
    .prepare(
      `UPDATE team_member_batches SET state = 'abandoned', updated_at = ? WHERE ${where.join(' AND ')}`
    )
    .run(...params)
  return Number(result.changes)
}

export function appendTeamContextSummary(
  this: Pick<OrchestrationDbConnection, 'db'>,
  input: TeamContextSummary
): TeamContextSummary {
  ensureTeamContextTables.call(this)
  this.db
    .prepare(`INSERT OR IGNORE INTO team_context_summaries(group_id,member_id,from_seq,through_seq,revision,covered_count,summary,generator,created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(
      input.groupId,
      input.memberId,
      input.fromSeq,
      input.throughSeq,
      input.revision,
      input.coveredCount,
      input.summary,
      input.generator,
      input.createdAt
    )
  const row = this.db
    .prepare(
      'SELECT * FROM team_context_summaries WHERE group_id=? AND member_id=? AND from_seq=? AND through_seq=? AND revision=?'
    )
    .get(input.groupId, input.memberId, input.fromSeq, input.throughSeq, input.revision) as Row
  return {
    groupId: String(row.group_id),
    memberId: String(row.member_id),
    fromSeq: Number(row.from_seq),
    throughSeq: Number(row.through_seq),
    revision: Number(row.revision),
    coveredCount: Number(row.covered_count),
    summary: String(row.summary),
    generator: String(row.generator),
    createdAt: Number(row.created_at)
  }
}

/**
 * A completed reply belongs to the seat that ran its operation, not to every seat of the same bot.
 * The frozen batch is the durable operation -> member identity and only exists after this turn's
 * context was set up for that exact member.sessionId. Missing proof stays visible (duplicates are
 * safe; hiding another seat's work is not).
 */
function isOwnCompletedReply(
  this: Pick<OrchestrationDbConnection, 'db'>,
  event: TeamEvent,
  cursor: Pick<TeamMemberCursor, 'groupId' | 'memberId' | 'botId'>
): boolean {
  if (
    event.kind !== 'message.reply_completed' ||
    event.actor.kind !== 'bot' ||
    event.actor.id !== cursor.botId ||
    !event.operationId
  )
    return false
  const owner: { member_id?: unknown } | undefined = this.db
    .prepare('SELECT member_id FROM team_member_batches WHERE operation_id = ? AND group_id = ?')
    .get(event.operationId, cursor.groupId)
  return owner?.member_id === cursor.memberId
}

/** Freeze the complete visible unread range for one wake. Calling again for the same operation reuses its batch. */
export function prepareTeamMemberBatch(
  this: Pick<OrchestrationDbConnection, 'db'>,
  input: {
    operationId: string
    groupId: string
    memberId: string
    now: number
    budgetChars?: number
  }
): TeamMemberBatch {
  // A replay gets the exact immutable batch the first attempt froze, even after newer events arrived.
  const existing = getTeamMemberBatch.call(this, input.operationId)
  if (existing) {
    if (existing.groupId !== input.groupId || existing.memberId !== input.memberId) {
      throw new TeamEventConflictError('This wake belongs to another group or seat.')
    }
    return existing
  }
  const cursor = getTeamMemberCursor.call(this, input.groupId, input.memberId)
  if (!cursor) throw new Error('No team member cursor exists for this seat.')
  const latest = latestVisibleTeamEventSeq.call(this, input.groupId, cursor.roomId)
  const throughSeq = Math.max(latest, cursor.ackedSeq)
  const fromSeq = cursor.ackedSeq + 1
  const events = listTeamEvents.call(this, input.groupId, {
    afterSeq: cursor.ackedSeq,
    throughSeq: latest,
    roomId: cursor.roomId
  })
  // Only this seat's own completed replies are already known to it. Other seats of the same Bot
  // (and its task/decision events) stay unread, as do its own non-reply facts such as mail lines.
  const unread = events.filter((event) => !isOwnCompletedReply.call(this, event, cursor))
  const hydration = hydrateTeamContext({
    events: unread,
    fromSeq,
    throughSeq,
    memberId: cursor.memberId,
    groupId: input.groupId,
    budgetChars: input.budgetChars,
    now: input.now
  })
  if (hydration.summary) appendTeamContextSummary.call(this, hydration.summary)
  return freezeTeamMemberBatch.call(this, {
    operationId: input.operationId,
    groupId: input.groupId,
    memberId: cursor.memberId,
    fromSeq,
    throughSeq,
    summaryThroughSeq: hydration.summaryThroughSeq,
    contextText: hydration.contextText,
    now: input.now
  })
}

/** Call only after the native turn durably completed. Idempotent; failed/abandoned batches never advance a cursor. */
export function acknowledgeCompletedTeamBatch(
  this: Pick<OrchestrationDbConnection, 'db'>,
  input: { groupId: string; memberId: string; operationId: string; now: number }
): boolean {
  const batch = getTeamMemberBatch.call(this, input.operationId)
  if (!batch || batch.groupId !== input.groupId || batch.memberId !== input.memberId) return false
  if (batch.state === 'failed' || batch.state === 'abandoned') return false
  this.db.exec('SAVEPOINT team_batch_ack')
  try {
    if (batch.state === 'prepared')
      setTeamMemberBatchState.call(this, input.operationId, 'admitted', input.now)
    if (batch.state === 'prepared' || batch.state === 'admitted')
      setTeamMemberBatchState.call(this, input.operationId, 'completed', input.now)
    ackTeamMemberCursor.call(this, input.groupId, input.memberId, batch.throughSeq, input.now)
    this.db.exec('RELEASE team_batch_ack')
    return true
  } catch (error) {
    this.db.exec('ROLLBACK TO team_batch_ack')
    this.db.exec('RELEASE team_batch_ack')
    throw error
  }
}

/** After a completed wake, account for its separately delivered trigger only when no other visible event would be skipped. */
export function acknowledgeDeliveredTeamTrigger(
  this: Pick<OrchestrationDbConnection, 'db'>,
  input: {
    groupId: string
    memberId: string
    operationId: string
    triggerSeq: number | null
    triggerSourceKey: string
    now: number
  }
): boolean {
  if (input.triggerSeq === null || !Number.isSafeInteger(input.triggerSeq) || input.triggerSeq < 0)
    return false
  const batch = getTeamMemberBatch.call(this, input.operationId)
  if (
    !batch ||
    batch.groupId !== input.groupId ||
    batch.memberId !== input.memberId ||
    batch.state !== 'completed'
  )
    return false
  const cursor = getTeamMemberCursor.call(this, input.groupId, input.memberId)
  if (!cursor) return false
  if (input.triggerSeq <= cursor.ackedSeq) return true
  if (input.triggerSeq <= batch.throughSeq) return false
  // Global seq gaps are normal when other groups append. Locate the delivered trigger itself first:
  // it may be authored by this bot (a mailbox line), so it must never be removed by the own filter.
  const between = listTeamEvents.call(this, input.groupId, {
    afterSeq: Math.max(cursor.ackedSeq, batch.throughSeq),
    throughSeq: input.triggerSeq,
    roomId: cursor.roomId
  })
  const trigger = between.find((event) => event.seq === input.triggerSeq)
  if (
    !trigger ||
    trigger.kind !== 'message.posted' ||
    trigger.sourceKind !== 'message' ||
    trigger.sourceKey !== input.triggerSourceKey
  )
    return false
  // Besides the trigger, only proven own completed replies of this same seat may be stepped over.
  // Every other visible event (another seat of this bot, a task/decision, a self-authored post)
  // blocks the ack so a later wake delivers it.
  if (
    between.some(
      (event) => event.seq !== trigger.seq && !isOwnCompletedReply.call(this, event, cursor)
    )
  )
    return false
  ackTeamMemberCursor.call(this, input.groupId, input.memberId, input.triggerSeq, input.now)
  return true
}

/** Persistence adapter for the pure read-only original-event reader; never acks or mutates. */
export function readTeamContextOriginalsPage(
  this: Pick<OrchestrationDbConnection, 'db'>,
  input: TeamContextOriginalRequest
): TeamContextOriginalPage {
  const events = listTeamEvents.call(this, input.groupId, {
    afterSeq: Math.max(0, input.fromSeq - 1),
    ...(input.throughSeq !== undefined ? { throughSeq: input.throughSeq } : {}),
    roomId: input.roomId
  })
  const owned = this.db
    .prepare('SELECT operation_id FROM team_member_batches WHERE group_id = ? AND member_id = ?')
    .all(input.groupId, input.memberId)
    .map((row) => String((row as { operation_id: unknown }).operation_id))
  return readTeamContextOriginals({ events, ownedOperationIds: new Set(owned) }, input)
}

export const teamEventDbMethods = {
  ensureTeamContextTables,
  appendTeamEvent,
  listTeamEvents,
  latestVisibleTeamEventSeq,
  ensureTeamMemberCursor,
  getTeamMemberCursor,
  ackTeamMemberCursor,
  freezeTeamMemberBatch,
  getTeamMemberBatch,
  setTeamMemberBatchState,
  terminateUnconsumedTeamMemberBatch,
  abandonTeamMemberBatches,
  appendTeamContextSummary,
  prepareTeamMemberBatch,
  acknowledgeCompletedTeamBatch,
  acknowledgeDeliveredTeamTrigger,
  readTeamContextOriginalsPage,
  teamEventSeqForSource
}
