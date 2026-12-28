/** Public, append-only team context contracts. Never contains private model reasoning. */
export type TeamEventActor = {
  kind: 'owner' | 'bot' | 'system' | 'remote'
  id?: string
  name?: string
}

export type TeamEventKind =
  | 'message.posted'
  | 'message.reply_completed'
  | 'task.created'
  | 'task.updated'
  | 'task.review_submitted'
  | 'task.accepted'
  | 'task.reopened'
  | 'task.stopped'
  | 'task.deleted'
  | 'file.declared'
  | 'file.updated'
  | 'file.missing'
  | 'announcement.published'
  | 'decision.recorded'
  | 'member.joined'
  | 'member.left'
  | 'member.paused'

export type TeamEvent = {
  seq: number
  eventId: string
  groupId: string
  /** null: visible throughout the group; '': original room; other: that thread. */
  roomId: string | null
  kind: TeamEventKind
  actor: TeamEventActor
  operationId?: string
  /** message / task / file / decision / member */
  entityKind?: string
  entityId?: string
  entityRevision?: number
  causationEventId?: string
  payloadVersion: number
  payload: unknown
  sourceKind: string
  sourceKey: string
  createdAt: number
}

export type TeamEventInput = Omit<TeamEvent, 'seq' | 'eventId' | 'payloadVersion'> & {
  eventId?: string
  payloadVersion?: number
}

/** ackedSeq advances only after successful consumption, never when a provider merely admits a turn. */
export type TeamMemberCursor = {
  groupId: string
  memberId: string
  botId: string
  roomId: string
  ackedSeq: number
  migrationBaselineSeq: number
  createdAt: number
  updatedAt: number
}

export type TeamMemberBatchState = 'prepared' | 'admitted' | 'completed' | 'failed' | 'abandoned'

/** A wake freezes exactly what it was given. Retries and new events never move its high-water mark. */
export type TeamMemberBatch = {
  operationId: string
  groupId: string
  memberId: string
  fromSeq: number
  throughSeq: number
  summaryThroughSeq: number
  contextText: string
  state: TeamMemberBatchState
  createdAt: number
  updatedAt: number
}

export type TeamContextSummary = {
  groupId: string
  memberId: string
  fromSeq: number
  throughSeq: number
  revision: number
  coveredCount: number
  summary: string
  generator: string
  createdAt: number
}
