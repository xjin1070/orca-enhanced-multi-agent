import type { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import type {
  BotGroupTask,
  BotGroupTaskReview
} from '../../../../shared/bots/bot-group-collaboration'
import {
  appendTeamEvent,
  ensureTeamContextTables
} from '../../orchestration/db/bot-groups/team-events-db'
import {
  projectTaskCreated,
  sameTaskReview,
  taskArtifactEventInput,
  taskArtifactEventKey,
  taskArtifactName
} from './task-team-events'

type TaskEventRow = {
  kind: string
  entity_revision: number | null
  payload_json: string
  created_at: number
}

type ExistingArtifact = {
  sourceKey: string
  taskRevision?: number
  path?: string
  backfilledSnapshot: boolean
}

/**
 * A live projection records the submitted review snapshot on the revision that submitted it and
 * keeps repeating that immutable snapshot on later task events (accepted, follow-up, progress).
 * Recover the first such live revision; backfilled snapshots are deliberately ignored so running
 * this function again cannot feed its own guesses back in as evidence.
 */
function liveReviewSubmission(
  conn: Pick<OrchestrationDb, 'db'>,
  groupId: string,
  task: BotGroupTask
): { revision: number; createdAt: number } | undefined {
  const rows = conn.db
    .prepare(
      `SELECT kind, entity_revision, payload_json, created_at FROM team_events
       WHERE group_id = ? AND source_kind = 'task' AND entity_kind = 'task' AND entity_id = ?
         AND kind IN ('task.review_submitted', 'task.updated')
       ORDER BY seq`
    )
    .all(groupId, task.id) as TaskEventRow[]
  const parsed: {
    kind: string
    revision: number
    payload: Record<string, unknown>
    createdAt: number
  }[] = []
  const reviewAtRevision = new Map<number, unknown>()
  for (const row of rows) {
    let decoded: unknown
    try {
      decoded = JSON.parse(row.payload_json)
    } catch {
      continue
    }
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) continue
    const payload = decoded as Record<string, unknown>
    if (payload.backfilledSnapshot === true) continue
    const revision = Number(row.entity_revision ?? payload.taskRevision)
    if (!Number.isSafeInteger(revision) || revision < 1 || revision > task.revision) continue
    parsed.push({ kind: row.kind, revision, payload, createdAt: Number(row.created_at) })
    if (!reviewAtRevision.has(revision)) reviewAtRevision.set(revision, payload.review)
  }
  let found: { revision: number; createdAt: number } | undefined
  for (const event of parsed) {
    if (event.payload.review === undefined) continue
    if (!sameTaskReview(event.payload.review, task.review)) continue
    const submitted =
      event.kind === 'task.review_submitted' ||
      (event.payload.status === 'review' &&
        reviewAtRevision.has(event.revision - 1) &&
        !sameTaskReview(reviewAtRevision.get(event.revision - 1), event.payload.review))
    if (!submitted) continue
    if (!found || event.revision < found.revision) {
      found = { revision: event.revision, createdAt: event.createdAt }
    }
  }
  return found
}

/** Standard bot review keys embed the revision that submitted the review; arbitrary legacy keys are not guessed. */
function reviewKeyRevision(
  review: BotGroupTaskReview | undefined,
  taskId: string
): number | undefined {
  if (!review) return undefined
  const prefixes = [
    `task-review:${taskId}:`,
    `task-report:progress:${taskId}:`,
    `task-decision:${taskId}:`
  ]
  for (const key of [review.messageId, review.operationId]) {
    if (typeof key !== 'string') continue
    for (const prefix of prefixes) {
      if (!key.startsWith(prefix)) continue
      const suffix = key.slice(prefix.length)
      if (!/^[1-9]\d*$/.test(suffix)) continue
      const revision = Number(suffix)
      if (Number.isSafeInteger(revision)) return revision
    }
  }
  return undefined
}

function existingTaskArtifacts(
  conn: Pick<OrchestrationDb, 'db'>,
  groupId: string,
  taskId: string
): ExistingArtifact[] {
  const rows = conn.db
    .prepare(
      `SELECT source_key, payload_json FROM team_events
       WHERE group_id = ? AND source_kind = 'artifact' AND kind = 'file.declared' ORDER BY seq`
    )
    .all(groupId) as { source_key: string; payload_json: string }[]
  const artifacts: ExistingArtifact[] = []
  for (const row of rows) {
    let decoded: unknown
    try {
      decoded = JSON.parse(row.payload_json)
    } catch {
      continue
    }
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) continue
    const payload = decoded as Record<string, unknown>
    if (payload.taskId !== taskId) continue
    artifacts.push({
      sourceKey: String(row.source_key),
      ...(typeof payload.taskRevision === 'number' ? { taskRevision: payload.taskRevision } : {}),
      ...(typeof payload.path === 'string' ? { path: payload.path } : {}),
      backfilledSnapshot: payload.backfilledSnapshot === true
    })
  }
  return artifacts
}

function recordedAt(task: BotGroupTask): number {
  const submittedAt = task.review?.submittedAt
  return typeof submittedAt === 'number' && Number.isFinite(submittedAt)
    ? submittedAt
    : task.updatedAt || task.createdAt
}

/** Current task rows retain only their final snapshot. Never fabricate intermediate revisions from it. */
export function backfillTaskTeamEvents(
  conn: Pick<OrchestrationDb, 'db'>,
  options: { groupId?: string } = {}
): { examined: number; created: number; skipped: number } {
  ensureTeamContextTables.call(conn)
  const table = conn.db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='bot_group_tasks'")
    .get()
  if (!table) return { examined: 0, created: 0, skipped: 0 }
  const rows = (
    options.groupId
      ? conn.db
          .prepare(
            'SELECT group_id, record FROM bot_group_tasks WHERE group_id = ? ORDER BY ordinal'
          )
          .all(options.groupId)
      : conn.db
          .prepare('SELECT group_id, record FROM bot_group_tasks ORDER BY group_id, ordinal')
          .all()
  ) as { group_id: string; record: string }[]
  const exists = (kind: string, key: string) =>
    Boolean(
      conn.db
        .prepare('SELECT 1 FROM team_events WHERE source_kind=? AND source_key=?')
        .get(kind, key)
    )
  let examined = 0,
    created = 0,
    skipped = 0
  for (const row of rows) {
    let task: BotGroupTask
    try {
      task = JSON.parse(row.record) as BotGroupTask
    } catch {
      skipped += 1
      continue
    }
    if (
      !task?.id ||
      typeof task.title !== 'string' ||
      !Number.isSafeInteger(task.revision) ||
      task.revision < 1
    ) {
      skipped += 1
      continue
    }
    examined += 1
    const taskId = task.id
    const groupId = task.groupId || row.group_id
    const key = `task:${taskId}:rev:${task.revision}`
    if (!exists('task', key)) {
      if (task.revision === 1) {
        const projected = projectTaskCreated(conn, task)
        if (projected.created) created += 1
        created += projected.artifactsCreated
      } else {
        const appended = appendTeamEvent.call(conn, {
          groupId,
          roomId: null,
          kind: 'task.updated',
          actor: { kind: 'system', name: 'task-backfill' },
          entityKind: 'task',
          entityId: taskId,
          entityRevision: task.revision,
          payload: {
            backfilledSnapshot: true,
            taskId,
            title: task.title,
            description: task.description,
            status: task.status,
            assigneeBotId: task.assigneeBotId,
            parentTaskId: task.parentTaskId,
            progress: task.progress,
            weight: task.weight,
            ...(task.review ? { review: task.review } : {}),
            ...(task.followUp ? { followUp: task.followUp } : {}),
            ...(task.failure ? { failure: task.failure } : {})
          },
          sourceKind: 'task',
          sourceKey: key,
          createdAt: task.updatedAt || task.createdAt
        })
        if (appended.created) created += 1
      }
    }
    const artifacts = Array.isArray(task.review?.artifacts) ? task.review.artifacts : []
    if (artifacts.length === 0) continue
    const evidence = task.revision === 1 ? undefined : liveReviewSubmission(conn, groupId, task)
    const fromKey = task.revision === 1 ? undefined : reviewKeyRevision(task.review, taskId)
    const candidate = evidence?.revision ?? (task.revision === 1 ? 1 : fromKey)
    const submittedRevision =
      candidate !== undefined && candidate >= 1 && candidate <= task.revision
        ? candidate
        : undefined
    const existing = existingTaskArtifacts(conn, groupId, taskId)
    for (const [index, artifact] of artifacts.entries()) {
      if (!artifact || typeof artifact.path !== 'string') continue
      if (submittedRevision !== undefined) {
        const artifactKey = taskArtifactEventKey(taskId, submittedRevision, index)
        if (existing.some((event) => event.sourceKey === artifactKey)) continue
        // Older backfills keyed retained artifacts by the row's final revision. Do not add a
        // second declaration for that same task/path when those legacy rows already exist.
        if (
          existing.some(
            (event) =>
              event.backfilledSnapshot &&
              event.path === artifact.path &&
              event.taskRevision !== undefined &&
              event.taskRevision >= submittedRevision
          )
        )
          continue
        const appended = appendTeamEvent.call(
          conn,
          taskArtifactEventInput({
            groupId,
            taskId,
            taskRevision: submittedRevision,
            artifact,
            index,
            createdAt: evidence?.createdAt ?? recordedAt(task),
            backfilled: true
          })
        )
        if (appended.created) created += 1
      } else {
        // No durable submission revision exists for this legacy snapshot (arbitrary ids, no live
        // events, final revision > 1). Keep the artifact visible as an explicitly flagged snapshot
        // without claiming it was declared at the final revision.
        const snapshotKey = `artifact:task:${taskId}:backfill:snapshot:${index}`
        if (
          existing.some((event) => event.sourceKey === snapshotKey || event.path === artifact.path)
        )
          continue
        const appended = appendTeamEvent.call(conn, {
          groupId,
          roomId: null,
          kind: 'file.declared',
          actor: { kind: 'system', name: 'task-backfill' },
          entityKind: 'file',
          entityId: artifact.path,
          payload: {
            taskId,
            path: artifact.path,
            kind: artifact.kind ?? 'file',
            name: taskArtifactName(artifact.path),
            backfilledSnapshot: true,
            snapshotRevision: task.revision,
            snapshotStatus: task.status
          },
          sourceKind: 'artifact',
          sourceKey: snapshotKey,
          createdAt: recordedAt(task)
        })
        if (appended.created) created += 1
      }
    }
  }
  return { examined, created, skipped }
}
