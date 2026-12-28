import type { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import type {
  BotGroupTask,
  BotGroupTaskReviewArtifact
} from '../../../../shared/bots/bot-group-collaboration'
import { appendTeamEvent } from '../../orchestration/db/bot-groups/team-events-db'
import type { TeamEventInput, TeamEventKind } from '../../../../shared/bots/team-context-types'

const SYSTEM_ACTOR = { kind: 'system' as const, name: 'task-pool' }
const IGNORED = new Set(['revision', 'updatedAt'])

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
  return JSON.stringify(value) ?? 'undefined'
}

/** Structural comparison for the review snapshot retained across later task revisions. */
export function sameTaskReview(left: unknown, right: unknown): boolean {
  return canonicalJson(left) === canonicalJson(right)
}

export function taskArtifactName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

/** Stable per-submission identity shared by live projection and legacy backfill. */
export function taskArtifactEventKey(taskId: string, revision: number, index: number): string {
  return `artifact:task:${taskId}:rev:${revision}:${index}`
}

/**
 * Build one declared-artifact event for the revision that actually submitted the review.
 * Backfilled events keep their provenance marker; source key, entity revision and core payload
 * fields match live projection so an already recorded declaration is recognised.
 */
export function taskArtifactEventInput(input: {
  groupId: string
  taskId: string
  taskRevision: number
  artifact: BotGroupTaskReviewArtifact
  index: number
  createdAt: number
  backfilled?: boolean
}): TeamEventInput {
  const path = input.artifact.path
  return {
    groupId: input.groupId,
    roomId: null,
    kind: 'file.declared',
    actor: input.backfilled ? { kind: 'system', name: 'task-backfill' } : SYSTEM_ACTOR,
    entityKind: 'file',
    entityId: path,
    entityRevision: input.taskRevision,
    payload: {
      taskId: input.taskId,
      taskRevision: input.taskRevision,
      path,
      kind: input.artifact.kind ?? 'file',
      name: taskArtifactName(path),
      ...(input.backfilled ? { backfilledSnapshot: true } : {})
    },
    sourceKind: 'artifact',
    sourceKey: taskArtifactEventKey(input.taskId, input.taskRevision, input.index),
    createdAt: input.createdAt
  }
}

function liveReviewArtifacts(
  db: Pick<OrchestrationDb, 'db'>,
  task: BotGroupTask,
  taskRevision: number,
  createdAt: number
): number {
  let created = 0
  for (const [index, artifact] of (task.review?.artifacts ?? []).entries()) {
    const result = appendTeamEvent.call(
      db as never,
      taskArtifactEventInput({
        groupId: task.groupId,
        taskId: task.id,
        taskRevision,
        artifact,
        index,
        createdAt
      })
    )
    if (result.created) created += 1
  }
  return created
}

function changedFields(
  previous: BotGroupTask,
  next: BotGroupTask
): Record<string, { from: unknown; to: unknown }> {
  const changed: Record<string, { from: unknown; to: unknown }> = {}
  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    if (IGNORED.has(key)) continue
    const from = (previous as unknown as Record<string, unknown>)[key]
    const to = (next as unknown as Record<string, unknown>)[key]
    if (JSON.stringify(from) !== JSON.stringify(to))
      changed[key] = { from: from ?? null, to: to ?? null }
  }
  return changed
}

function revisionKind(previous: BotGroupTask, next: BotGroupTask): TeamEventKind {
  if (next.status === 'review' && previous.status !== 'review') return 'task.review_submitted'
  if (next.status === 'done' && previous.status !== 'done') return 'task.accepted'
  if (next.status === 'stopped' && previous.status !== 'stopped') return 'task.stopped'
  return 'task.updated'
}

/** Task and artifact facts enter the public log with stable revision keys; private chat/tool reasoning never does. */
export function projectTaskCreated(
  db: Pick<OrchestrationDb, 'db'>,
  task: BotGroupTask
): { created: boolean; artifactsCreated: number } {
  const result = appendTeamEvent.call(db as never, {
    groupId: task.groupId,
    roomId: null,
    kind: 'task.created',
    actor: SYSTEM_ACTOR,
    entityKind: 'task',
    entityId: task.id,
    entityRevision: task.revision,
    payload: {
      taskId: task.id,
      title: task.title,
      description: task.description,
      status: task.status,
      assigneeBotId: task.assigneeBotId,
      parentTaskId: task.parentTaskId,
      progress: task.progress,
      weight: task.weight
    },
    sourceKind: 'task',
    sourceKey: `task:${task.id}:rev:${task.revision}`,
    createdAt: task.createdAt
  })
  // Initial snapshots normally have no review, but imported/legacy rev1 rows can carry artifacts.
  const artifactsCreated = liveReviewArtifacts(
    db,
    task,
    task.revision,
    task.updatedAt || task.createdAt
  )
  return { created: result.created, artifactsCreated }
}

export function projectTaskRevision(
  db: Pick<OrchestrationDb, 'db'>,
  previous: BotGroupTask,
  next: BotGroupTask
): void {
  const kind = revisionKind(previous, next)
  appendTeamEvent.call(db as never, {
    groupId: next.groupId,
    roomId: null,
    kind,
    actor: SYSTEM_ACTOR,
    entityKind: 'task',
    entityId: next.id,
    entityRevision: next.revision,
    payload: {
      taskId: next.id,
      title: next.title,
      status: next.status,
      previousStatus: previous.status,
      assigneeBotId: next.assigneeBotId,
      progress: next.progress,
      changed: changedFields(previous, next),
      ...(next.review ? { review: next.review } : {}),
      ...(next.followUp ? { followUp: next.followUp } : {})
    },
    sourceKind: 'task',
    sourceKey: `task:${next.id}:rev:${next.revision}`,
    createdAt: next.updatedAt
  })
  // Accepted/follow-up revisions retain the submitted review snapshot. Only the revision that
  // enters review (or replaces it while staying in review) declares files; later snapshots must not.
  const reviewChanged = !sameTaskReview(previous.review, next.review)
  if (
    next.status === 'review' &&
    (kind === 'task.review_submitted' || reviewChanged) &&
    (next.review?.artifacts?.length ?? 0) > 0
  ) {
    liveReviewArtifacts(db, next, next.revision, next.updatedAt)
  }
}
