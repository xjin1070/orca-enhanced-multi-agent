import type { TeamEvent } from './team-context-types'

/**
 * Pure, read-only reader for original team events.
 *
 * The persistence adapter supplies a snapshot (events already loaded for the group, plus the
 * operation ids this seat owns according to team_member_batches). This module never queries a
 * database, never acknowledges a cursor, never freezes a batch and never mutates its input.
 * Visibility mirrors listTeamEvents + prepareTeamMemberBatch:
 *   - same group only;
 *   - group-wide events (roomId === null) plus events of the member's own room ('': main room);
 *   - a seat's own completed replies are hidden only when actor.kind === 'bot', actor id matches
 *     the seat's botId, and the operation is proven to belong to that same seat. Everything else
 *     stays visible, so another seat's work is never swallowed.
 */
export type TeamContextReader = {
  readonly groupId: string
  readonly memberId: string
  /** '' is the main room; a thread id is that thread. Mirrors team_member_cursors.room_id. */
  readonly roomId: string
  readonly botId?: string
  /** operation_id values from team_member_batches owned by this memberId. */
  readonly ownedOperationIds?: ReadonlySet<string>
}

/** Read-only input supplied by the DB/RPC adapter. Events are originals; payloads are never rewritten here. */
export type TeamContextOriginalSnapshot = {
  readonly events: readonly TeamEvent[]
  readonly ownedOperationIds?: ReadonlySet<string>
}

export type TeamContextOriginalRequest = {
  readonly groupId: string
  readonly memberId: string
  readonly roomId: string
  readonly botId?: string
  /** Inclusive lower bound. */
  readonly fromSeq: number
  /** Inclusive upper bound. Defaults to the end of the log. */
  readonly throughSeq?: number
  /** Page size. Defaults to 50 and is clamped to 1..200. */
  readonly limit?: number
}

export type TeamContextOriginalPage = {
  readonly groupId: string
  readonly memberId: string
  readonly fromSeq: number
  readonly throughSeq: number
  /** Original events (payload intact), ascending by seq. */
  readonly events: TeamEvent[]
  readonly returned: number
  readonly hasMore: boolean
  /** Last returned seq + 1, or null when the visible range is exhausted. */
  readonly nextFromSeq: number | null
}

export const TEAM_CONTEXT_ORIGINAL_DEFAULT_LIMIT = 50
export const TEAM_CONTEXT_ORIGINAL_MAX_LIMIT = 200

function compareBySeq(left: TeamEvent, right: TeamEvent): number {
  if (left.seq !== right.seq) {
    return left.seq - right.seq
  }
  return left.eventId < right.eventId ? -1 : left.eventId > right.eventId ? 1 : 0
}

/** Group-wide events and events of the requested room are visible; other rooms are not. */
export function teamEventRoomVisible(event: Pick<TeamEvent, 'roomId'>, roomId: string): boolean {
  return event.roomId === null || event.roomId === roomId
}

/** True only for this seat's own completed reply, using the same proof as prepareTeamMemberBatch. */
export function isOwnTeamCompletedReply(
  event: TeamEvent,
  viewer: Pick<TeamContextReader, 'botId' | 'ownedOperationIds'>
): boolean {
  return (
    event.kind === 'message.reply_completed' &&
    event.actor.kind === 'bot' &&
    viewer.botId !== undefined &&
    event.actor.id === viewer.botId &&
    typeof event.operationId === 'string' &&
    event.operationId.length > 0 &&
    viewer.ownedOperationIds?.has(event.operationId) === true
  )
}

/** Read-model visibility for one member. Missing proof of ownership keeps an event visible (duplicates are safe). */
export function teamEventVisibleToMember(
  event: TeamEvent,
  viewer: Omit<TeamContextReader, 'memberId'>
): boolean {
  if (event.groupId !== viewer.groupId) {
    return false
  }
  if (!teamEventRoomVisible(event, viewer.roomId)) {
    return false
  }
  return !isOwnTeamCompletedReply(event, viewer)
}

function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return TEAM_CONTEXT_ORIGINAL_DEFAULT_LIMIT
  }
  return Math.min(TEAM_CONTEXT_ORIGINAL_MAX_LIMIT, Math.max(1, Math.floor(limit)))
}

function emptyPage(
  request: TeamContextOriginalRequest,
  fromSeq: number,
  throughSeq: number
): TeamContextOriginalPage {
  return {
    groupId: request.groupId,
    memberId: request.memberId,
    fromSeq,
    throughSeq,
    events: [],
    returned: 0,
    hasMore: false,
    nextFromSeq: null
  }
}

/**
 * Read a seq range of original events for one member, paginated ascending. Read-only by construction:
 * it returns existing event records untouched and has no side channel to storage, cursors or batches.
 */
export function readTeamContextOriginals(
  snapshot: TeamContextOriginalSnapshot,
  request: TeamContextOriginalRequest
): TeamContextOriginalPage {
  const inclusiveThrough = request.throughSeq ?? Number.MAX_SAFE_INTEGER
  if (
    !Number.isSafeInteger(request.fromSeq) ||
    request.fromSeq < 1 ||
    !Number.isSafeInteger(inclusiveThrough) ||
    inclusiveThrough < 0
  ) {
    return emptyPage(
      request,
      Number.isSafeInteger(request.fromSeq) ? request.fromSeq : 1,
      Number.isSafeInteger(inclusiveThrough) ? inclusiveThrough : 0
    )
  }
  if (inclusiveThrough < request.fromSeq) {
    return emptyPage(request, request.fromSeq, inclusiveThrough)
  }
  const viewer: TeamContextReader = {
    groupId: request.groupId,
    memberId: request.memberId,
    roomId: request.roomId,
    botId: request.botId,
    ownedOperationIds: snapshot.ownedOperationIds
  }
  const visible = snapshot.events
    .filter(
      (event) =>
        event.seq >= request.fromSeq &&
        event.seq <= inclusiveThrough &&
        teamEventVisibleToMember(event, viewer)
    )
    .sort(compareBySeq)
  const limit = clampLimit(request.limit)
  const events = visible.slice(0, limit)
  const hasMore = visible.length > events.length
  const last = events.at(-1)
  return {
    groupId: request.groupId,
    memberId: request.memberId,
    fromSeq: request.fromSeq,
    throughSeq: inclusiveThrough,
    events,
    returned: events.length,
    hasMore,
    nextFromSeq: hasMore && last ? last.seq + 1 : null
  }
}

/** Look up one original by seq under the same visibility rules. */
export function findTeamContextOriginal(
  snapshot: TeamContextOriginalSnapshot,
  request: Omit<TeamContextOriginalRequest, 'fromSeq' | 'throughSeq' | 'limit'>,
  seq: number
): TeamEvent | null {
  if (!Number.isSafeInteger(seq) || seq < 1) {
    return null
  }
  const page = readTeamContextOriginals(snapshot, {
    ...request,
    fromSeq: seq,
    throughSeq: seq,
    limit: 1
  })
  return page.events.find((event) => event.seq === seq) ?? null
}
