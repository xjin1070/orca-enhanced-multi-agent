import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { z } from 'zod'
import type { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import { projectTaskCreated, projectTaskRevision } from './task-team-events'
import { appendTeamEvent } from '../../orchestration/db/bot-groups/team-events-db'
import type { TeamEventInput } from '../../../../shared/bots/team-context-types'
import type {
  BotGroupAnnouncement,
  BotGroupAnnouncementAttachment,
  BotGroupAnnouncementRead,
  BotGroupCollaborationSnapshot,
  BotPublicCard,
  BotGroupPromptTemplate,
  BotGroupTask,
  BotGroupTaskPatch,
  BotGroupTaskStatus
} from '../../../../shared/bots/bot-group-collaboration'
import {
  BotGroupAnnouncementPublish,
  BotGroupAnnouncementAck,
  BotGroupTaskCreate,
  BotGroupTaskUpdate,
  BotGroupTaskStop,
  BotGroupTaskDelete,
  BotGroupPromptTemplateSave,
  BotGroupPromptTemplateDelete,
  BotGroupBotTaskCreate,
  BotGroupTaskFollowUpAsk,
  BotGroupBotTaskFollowUpDecision
} from '../../../../shared/bots/bot-group-collaboration'

type Db = OrchestrationDb['db']
type RuntimeWithDb = { getOrchestrationDb(): OrchestrationDb }

class InvalidBotSubtaskError extends Error {}

function database(runtime: unknown): Db {
  return (runtime as RuntimeWithDb).getOrchestrationDb().db
}

export function ensureBotGroupCollaborationTables(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS bot_group_announcements (
      group_id TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      record TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bot_group_announcement_reads (
      group_id TEXT NOT NULL,
      bot_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      acknowledged_at INTEGER NOT NULL,
      PRIMARY KEY (group_id, bot_id)
    );
    CREATE TABLE IF NOT EXISTS bot_group_tasks (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      record TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS bot_group_tasks_group ON bot_group_tasks(group_id, ordinal);
    CREATE TABLE IF NOT EXISTS bot_group_prompt_templates (
      id TEXT PRIMARY KEY,
      group_id TEXT NOT NULL,
      ordinal INTEGER NOT NULL,
      revision INTEGER NOT NULL,
      record TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS bot_group_prompt_templates_group ON bot_group_prompt_templates(group_id, ordinal);
    CREATE TABLE IF NOT EXISTS bot_group_collaboration_stamps (group_id TEXT PRIMARY KEY, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_public_cards (bot_id TEXT PRIMARY KEY, record TEXT NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_group_card_deliveries (group_id TEXT NOT NULL, bot_id TEXT NOT NULL, cards_hash TEXT NOT NULL, delivered_at INTEGER NOT NULL, PRIMARY KEY (group_id, bot_id));
  `)
}

function parseJson<T>(raw: unknown): T | null {
  try {
    return JSON.parse(String(raw)) as T
  } catch {
    return null
  }
}
function attachmentKind(name: string, mime: string): BotGroupAnnouncementAttachment['kind'] {
  if (mime.startsWith('image/')) return 'image'
  if (/\.(zip|rar|7z|tar|gz|tgz)$/i.test(name)) return 'archive'
  if (/\.(pdf|docx?|xlsx?|pptx?|md|txt|csv|json|ya?ml)$/i.test(name) || mime.startsWith('text/'))
    return 'document'
  return 'other'
}

export function readCollaboration(
  runtime: unknown,
  groupId: string
): BotGroupCollaborationSnapshot {
  const db = database(runtime)
  ensureBotGroupCollaborationTables(db)
  const announcementRow = db
    .prepare('SELECT record FROM bot_group_announcements WHERE group_id = ?')
    .get(groupId) as { record?: string } | undefined
  const announcement = announcementRow
    ? parseJson<BotGroupAnnouncement>(announcementRow.record)
    : null
  const reads = (
    db
      .prepare(
        'SELECT group_id, bot_id, version, acknowledged_at FROM bot_group_announcement_reads WHERE group_id = ? ORDER BY acknowledged_at'
      )
      .all(groupId) as any[]
  ).map((row) => ({
    groupId: String(row.group_id),
    botId: String(row.bot_id),
    version: Number(row.version),
    acknowledgedAt: Number(row.acknowledged_at)
  })) as BotGroupAnnouncementRead[]
  const tasks = (
    db
      .prepare('SELECT record FROM bot_group_tasks WHERE group_id = ? ORDER BY ordinal')
      .all(groupId) as any[]
  )
    .map((row) => parseJson<BotGroupTask>(row.record))
    .filter((task): task is BotGroupTask => task !== null)
  // Rollup parents with children mirror those children; counting both would double-weight the work.
  // A rollup task that delivered directly with no children remains a leaf and counts itself.
  const parentIds = new Set(tasks.map((task) => task.parentTaskId).filter(Boolean))
  const leafTasks = tasks.filter(
    (task) => task.progressMode !== 'rollup' || !parentIds.has(task.id)
  )
  const totalWeight = leafTasks.reduce((sum, task) => sum + task.weight, 0)
  const weighted = leafTasks.reduce(
    (sum, task) =>
      sum +
      task.weight * (task.status === 'done' ? 100 : task.status === 'canceled' ? 0 : task.progress),
    0
  )
  const templates = (
    db
      .prepare('SELECT record FROM bot_group_prompt_templates WHERE group_id = ? ORDER BY ordinal')
      .all(groupId) as { record: string }[]
  )
    .map((row) => parseJson<BotGroupPromptTemplate>(row.record))
    .filter((template): template is BotGroupPromptTemplate => template !== null)
  const cards = (
    db.prepare('SELECT record FROM bot_public_cards ORDER BY bot_id').all() as { record: string }[]
  )
    .map((row) => parseJson<BotPublicCard>(row.record))
    .filter((card): card is BotPublicCard => card !== null)
  const cardDeliveries = (
    db
      .prepare(
        'SELECT bot_id, cards_hash, delivered_at FROM bot_group_card_deliveries WHERE group_id = ?'
      )
      .all(groupId) as any[]
  ).map((row) => ({
    botId: String(row.bot_id),
    cardsHash: String(row.cards_hash),
    deliveredAt: Number(row.delivered_at)
  }))
  const stamps = [
    ...(db
      .prepare('SELECT updated_at FROM bot_group_announcements WHERE group_id = ?')
      .all(groupId) as { updated_at: number }[]),
    ...(db
      .prepare(
        'SELECT acknowledged_at AS updated_at FROM bot_group_announcement_reads WHERE group_id = ?'
      )
      .all(groupId) as { updated_at: number }[]),
    ...(db.prepare('SELECT updated_at FROM bot_group_tasks WHERE group_id = ?').all(groupId) as {
      updated_at: number
    }[]),
    ...(db
      .prepare('SELECT updated_at FROM bot_group_prompt_templates WHERE group_id = ?')
      .all(groupId) as { updated_at: number }[]),
    ...(db
      .prepare('SELECT updated_at FROM bot_group_collaboration_stamps WHERE group_id = ?')
      .all(groupId) as { updated_at: number }[]),
    ...(db.prepare('SELECT updated_at FROM bot_public_cards').all() as { updated_at: number }[]),
    ...(db
      .prepare(
        'SELECT delivered_at AS updated_at FROM bot_group_card_deliveries WHERE group_id = ?'
      )
      .all(groupId) as { updated_at: number }[])
  ]
  return {
    groupId,
    announcement,
    reads,
    tasks,
    templates,
    cards,
    cardDeliveries,
    totalProgress: totalWeight > 0 ? Math.round(weighted / totalWeight) : 0,
    updatedAt: stamps.reduce((max, row) => Math.max(max, Number(row.updated_at) || 0), 0)
  }
}

/** Server long-poll: returns as soon as this group's persisted collaboration revision changes, or at timeout. */
export async function waitCollaboration(
  runtime: unknown,
  groupId: string,
  since: number,
  timeoutMs: number
): Promise<BotGroupCollaborationSnapshot> {
  const deadline = Date.now() + Math.max(0, Math.min(timeoutMs, 15000))
  let snapshot = readCollaboration(runtime, groupId)
  while (snapshot.updatedAt <= since && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 120))
    snapshot = readCollaboration(runtime, groupId)
  }
  return snapshot
}

/** Group-wide announcement projection: text and version are preserved; attachment bytes and host paths stay out of the event log. */
export function announcementPublishedEventInput(
  announcement: BotGroupAnnouncement
): TeamEventInput {
  return {
    groupId: announcement.groupId,
    roomId: null,
    kind: 'announcement.published',
    actor: { kind: 'owner' },
    entityKind: 'announcement',
    entityId: `announcement:${announcement.groupId}`,
    entityRevision: announcement.version,
    payload: {
      groupId: announcement.groupId,
      version: announcement.version,
      title: announcement.title,
      text: announcement.text,
      publishedAt: announcement.publishedAt,
      attachments: announcement.attachments.map((file) => ({
        id: file.id,
        name: file.name,
        mime: file.mime,
        bytes: file.bytes,
        kind: file.kind
      }))
    },
    sourceKind: 'announcement',
    sourceKey: `announcement:${announcement.groupId}:v${announcement.version}`,
    createdAt: announcement.publishedAt
  }
}

export function publishAnnouncement(
  runtime: unknown,
  input: z.infer<typeof BotGroupAnnouncementPublish>,
  storageRoot?: string
): BotGroupAnnouncement {
  const db = database(runtime)
  ensureBotGroupCollaborationTables(db)
  const currentRow = db
    .prepare('SELECT version FROM bot_group_announcements WHERE group_id = ?')
    .get(input.groupId) as { version?: number } | undefined
  const currentVersion = Number(currentRow?.version ?? 0)
  if (currentVersion !== input.expectedVersion)
    throw new Error('公告已被其他窗口更新，请刷新后再编辑。')
  const version = currentVersion + 1
  const storageDir = storageRoot
    ? join(storageRoot, encodeURIComponent(input.groupId), `v${version}`)
    : undefined
  if (storageDir) mkdirSync(storageDir, { recursive: true })
  const attachments = input.attachments.map((file) => {
    const clean = file.dataBase64.replace(/^data:[^;]+;base64,/, '')
    const bytes = Buffer.from(clean, 'base64')
    if (bytes.length > 16_000_000) throw new Error(`附件 ${file.name} 超过单文件大小限制。`)
    const id = randomUUID()
    const safeName = file.name.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
    const storedPath = storageDir ? join(storageDir, `${id}-${safeName}`) : undefined
    if (storedPath) writeFileSync(storedPath, bytes)
    return {
      id: id,
      name: file.name,
      mime: file.mime || 'application/octet-stream',
      bytes: bytes.length,
      kind: attachmentKind(file.name, file.mime),
      dataBase64: bytes.toString('base64'),
      ...(storedPath ? { storedPath } : {})
    } satisfies BotGroupAnnouncementAttachment
  })
  const totalBytes = attachments.reduce((sum, file) => sum + file.bytes, 0)
  if (totalBytes > 30_000_000) throw new Error('公告附件总量不能超过约 30 MB。')
  const announcement: BotGroupAnnouncement = {
    groupId: input.groupId,
    version: currentVersion + 1,
    title: input.title,
    text: input.text,
    attachments,
    publishedAt: Date.now()
  }
  db.exec('SAVEPOINT announcement_publish')
  try {
    db.prepare(
      'INSERT INTO bot_group_announcements(group_id, version, record, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(group_id) DO UPDATE SET version=excluded.version, record=excluded.record, updated_at=excluded.updated_at'
    ).run(
      input.groupId,
      announcement.version,
      JSON.stringify(announcement),
      announcement.publishedAt
    )
    appendTeamEvent.call(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: publishAnnouncement is only wired to the runtime service whose getOrchestrationDb() is this OrchestrationDb connection.
      (runtime as RuntimeWithDb).getOrchestrationDb(),
      announcementPublishedEventInput(announcement)
    )
    db.exec('RELEASE announcement_publish')
  } catch (error) {
    db.exec('ROLLBACK TO announcement_publish')
    db.exec('RELEASE announcement_publish')
    throw error
  }
  return announcement
}

export function acknowledgeAnnouncement(
  runtime: unknown,
  input: z.infer<typeof BotGroupAnnouncementAck>
): BotGroupAnnouncementRead {
  const db = database(runtime)
  ensureBotGroupCollaborationTables(db)
  const announcement = readCollaboration(runtime, input.groupId).announcement
  if (!announcement || announcement.version !== input.version)
    throw new Error('公告版本已经变化，请重新阅读当前版本。')
  const at = Date.now()
  db.prepare(
    'INSERT INTO bot_group_announcement_reads(group_id, bot_id, version, acknowledged_at) VALUES (?, ?, ?, ?) ON CONFLICT(group_id, bot_id) DO UPDATE SET version=excluded.version, acknowledged_at=excluded.acknowledged_at'
  ).run(input.groupId, input.botId, input.version, at)
  return { groupId: input.groupId, botId: input.botId, version: input.version, acknowledgedAt: at }
}

const TRANSITIONS: Record<BotGroupTaskStatus, readonly BotGroupTaskStatus[]> = {
  pending: ['claimed', 'blocked', 'canceled'],
  claimed: ['in_progress', 'pending', 'blocked', 'canceled', 'stopped'],
  in_progress: ['review', 'done', 'blocked', 'failed', 'stopped', 'claimed'],
  blocked: ['pending', 'claimed', 'in_progress', 'canceled'],
  review: ['done', 'in_progress', 'failed', 'canceled'],
  done: ['in_progress', 'claimed', 'pending', 'canceled'],
  stopped: ['in_progress', 'claimed', 'pending', 'canceled'],
  failed: ['in_progress', 'claimed', 'canceled'],
  canceled: ['pending', 'claimed']
}

function validateParent(
  tasks: BotGroupTask[],
  taskId: string | null,
  parentTaskId: string | null | undefined
): void {
  if (!parentTaskId) return
  if (parentTaskId === taskId) throw new Error('任务不能依赖自己。')
  const parent = tasks.find((task) => task.id === parentTaskId)
  if (!parent) throw new Error('依赖任务不在本任务池中。')
  let cursor: BotGroupTask | undefined = parent
  const seen = new Set<string>()
  while (cursor?.parentTaskId && !seen.has(cursor.id)) {
    seen.add(cursor.id)
    if (cursor.parentTaskId === taskId) throw new Error('任务依赖不能形成循环。')
    cursor = tasks.find((task) => task.id === cursor?.parentTaskId)
  }
}

export function createTask(
  runtime: unknown,
  input: z.infer<typeof BotGroupTaskCreate>
): BotGroupCollaborationSnapshot {
  const db = database(runtime)
  ensureBotGroupCollaborationTables(db)
  const current = readCollaboration(runtime, input.groupId)
  validateParent(current.tasks, null, input.parentTaskId)
  const now = Date.now()
  const task: BotGroupTask = {
    id: randomUUID(),
    groupId: input.groupId,
    revision: 1,
    title: input.title.trim(),
    description: input.description?.trim() ?? '',
    status: input.assigneeBotId ? 'claimed' : 'pending',
    assigneeBotId: input.assigneeBotId ?? null,
    progress: 0,
    progressMode: input.progressMode ?? 'manual',
    weight: input.weight ?? 1,
    priority: input.priority ?? 'normal',
    parentTaskId: input.parentTaskId ?? null,
    createdAt: now,
    updatedAt: now
  }
  const ordinal =
    current.tasks.reduce((max, value) => Math.max(max, Number.parseInt(value.id, 10) || 0), 0) + 1
  db.exec('SAVEPOINT bot_task_create')
  try {
    db.prepare(
      'INSERT INTO bot_group_tasks(id, group_id, ordinal, revision, record, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(task.id, input.groupId, ordinal, task.revision, JSON.stringify(task), now)
    projectTaskCreated({ db }, task)
    if (task.parentTaskId) {
      markTaskAsRollup(db, input.groupId, task.parentTaskId, now)
      recalculateRollupAncestors(db, input.groupId, task.parentTaskId, now)
    }
    db.exec('RELEASE bot_task_create')
  } catch (error) {
    db.exec('ROLLBACK TO bot_task_create')
    db.exec('RELEASE bot_task_create')
    throw error
  }
  return readCollaboration(runtime, input.groupId)
}

/** Once a task owns a child, its progress is derived from weighted children and can no longer be dragged. */
function markTaskAsRollup(db: Db, groupId: string, taskId: string, now: number): void {
  const row = db
    .prepare('SELECT revision, record FROM bot_group_tasks WHERE id = ? AND group_id = ?')
    .get(taskId, groupId) as { revision: number; record: string } | undefined
  if (!row) return
  const task = parseJson<BotGroupTask>(row.record)
  if (!task || task.progressMode === 'rollup') return
  const next: BotGroupTask = {
    ...task,
    progressMode: 'rollup',
    progress: 0,
    revision: row.revision + 1,
    updatedAt: now
  }
  const marked = db
    .prepare(
      'UPDATE bot_group_tasks SET revision = ?, record = ?, updated_at = ? WHERE id = ? AND group_id = ? AND revision = ?'
    )
    .run(next.revision, JSON.stringify(next), now, taskId, groupId, row.revision)
  if (Number(marked.changes) === 1) projectTaskRevision({ db } as never, task, next)
}

/** Weighted child rollup, propagated up through nested rollup parents without touching leaf progress. */
function recalculateRollupAncestors(
  db: Db,
  groupId: string,
  parentId: string | null,
  now: number
): void {
  let currentId = parentId
  const visited = new Set<string>()
  while (currentId && !visited.has(currentId)) {
    visited.add(currentId)
    const rows = db
      .prepare('SELECT record FROM bot_group_tasks WHERE group_id = ?')
      .all(groupId) as { record: string }[]
    const tasks = rows
      .map((row) => parseJson<BotGroupTask>(row.record))
      .filter((task): task is BotGroupTask => task !== null)
    const parent = tasks.find((task) => task.id === currentId)
    if (!parent || parent.progressMode !== 'rollup') break
    const children = tasks.filter((task) => task.parentTaskId === parent.id)
    const totalWeight = children.reduce((sum, child) => sum + child.weight, 0)
    const nextProgress =
      totalWeight > 0
        ? Math.round(
            children.reduce(
              (sum, child) =>
                sum +
                child.weight *
                  (child.status === 'done'
                    ? 100
                    : child.status === 'canceled'
                      ? 0
                      : child.progress),
              0
            ) / totalWeight
          )
        : 0
    if (nextProgress !== parent.progress) {
      const next: BotGroupTask = {
        ...parent,
        progress: nextProgress,
        revision: parent.revision + 1,
        updatedAt: now
      }
      const result = db
        .prepare(
          'UPDATE bot_group_tasks SET revision = ?, record = ?, updated_at = ? WHERE id = ? AND group_id = ? AND revision = ?'
        )
        .run(next.revision, JSON.stringify(next), now, next.id, groupId, parent.revision)
      if (Number(result.changes) !== 1) throw new Error('父任务汇总时版本发生变化，请刷新后重试。')
      projectTaskRevision({ db } as never, parent, next)
    }
    currentId = parent.parentTaskId
  }
}

/** A Bot that owns a parent task (the lead in lead mode) may delegate concrete subtasks to group members. */
export function createBotSubtask(
  runtime: unknown,
  groupId: string,
  callerBotId: string,
  memberBotIds: readonly string[],
  input: z.infer<typeof BotGroupBotTaskCreate>
): { snapshot: BotGroupCollaborationSnapshot; task: BotGroupTask } {
  const current = readCollaboration(runtime, groupId)
  const parent = current.tasks.find((task) => task.id === input.parentTaskId)
  if (!parent) throw new Error('父任务不存在或已经被删除。')
  if (parent.assigneeBotId !== callerBotId)
    throw new InvalidBotSubtaskError('只有被指派负责父任务的 Bot 才能为它创建子任务。')
  if (!['claimed', 'in_progress', 'blocked', 'review'].includes(parent.status))
    throw new InvalidBotSubtaskError('父任务已结束，不能继续创建子任务。')
  if (input.assigneeBotId && !memberBotIds.includes(input.assigneeBotId))
    throw new InvalidBotSubtaskError('子任务的负责人必须是本群成员。')
  const snapshot = createTask(runtime, {
    groupId,
    title: input.title.trim(),
    description: input.description?.trim(),
    assigneeBotId: input.assigneeBotId ?? null,
    parentTaskId: parent.id,
    weight: input.weight,
    priority: input.priority
  })
  const beforeIds = new Set(current.tasks.map((task) => task.id))
  const task = snapshot.tasks.find((candidate) => !beforeIds.has(candidate.id))
  if (!task) throw new Error('创建子任务后未能读取任务记录。')
  return { snapshot, task }
}

export function updateTask(
  runtime: unknown,
  input: z.infer<typeof BotGroupTaskUpdate>
): BotGroupCollaborationSnapshot {
  const db = database(runtime)
  ensureBotGroupCollaborationTables(db)
  const current = readCollaboration(runtime, input.groupId)
  const existing = current.tasks.find((task) => task.id === input.taskId)
  if (!existing) throw new Error('任务不存在或已经删除。')
  if (existing.revision !== input.expectedRevision)
    throw new Error('任务已被其他操作更新，请刷新后重试。')
  const patch: BotGroupTaskPatch = input.patch
  if (
    patch.status &&
    patch.status !== existing.status &&
    !TRANSITIONS[existing.status].includes(patch.status)
  )
    throw new Error(`不能从「${existing.status}」直接切换到「${patch.status}」。`)
  validateParent(current.tasks, existing.id, patch.parentTaskId)
  const rollup = existing.progressMode === 'rollup'
  if (rollup && patch.progress !== undefined)
    throw new Error('该任务的进度由子任务自动汇总，不能手动修改。')
  const children = current.tasks.filter((task) => task.parentTaskId === existing.id)
  if (rollup && children.length > 0 && (patch.status === 'review' || patch.status === 'done')) {
    if (children.some((child) => child.status !== 'done'))
      throw new Error('仍有子任务未完成，不能提交验收或标记完成。')
  }
  const now = Date.now()
  const next: BotGroupTask = {
    ...existing,
    ...patch,
    revision: existing.revision + 1,
    updatedAt: now
  }
  if (patch.assigneeBotId === null && next.status === 'claimed') next.status = 'pending'
  if (patch.assigneeBotId && next.status === 'pending') next.status = 'claimed'
  const reopening =
    ['done', 'stopped', 'failed', 'canceled'].includes(existing.status) &&
    ['pending', 'claimed', 'in_progress'].includes(next.status)
  if (reopening) {
    // A retry starts a fresh delivery cycle; stale completion evidence must not leak into it.
    delete next.completedAt
    delete next.stoppedAt
    delete next.review
    delete next.followUp
    delete next.failure
  }
  if (!rollup) {
    if (next.status === 'done') next.progress = 100
    else if (next.status === 'review') next.progress = Math.max(next.progress, 95)
    else if (
      next.status !== existing.status &&
      (next.status === 'claimed' ||
        next.status === 'pending' ||
        (reopening && next.status === 'in_progress' && patch.progress === undefined))
    )
      next.progress = 0
  } else if (children.length === 0 && next.status === 'done') {
    // A lead that delivered directly without delegating still gets a truthful completed state.
    next.progress = 100
  } else if (children.length === 0 && next.status === 'review') {
    next.progress = Math.max(existing.progress, 95)
  } else {
    next.progress = existing.progress
  }
  if (next.status === 'done') next.completedAt = now
  if (next.status === 'stopped') next.stoppedAt = now
  next.progress = Math.max(0, Math.min(100, next.progress))
  db.exec('SAVEPOINT bot_task_update')
  try {
    db.prepare(
      'UPDATE bot_group_tasks SET revision = ?, record = ?, updated_at = ? WHERE id = ? AND group_id = ? AND revision = ?'
    ).run(
      next.revision,
      JSON.stringify(next),
      next.updatedAt,
      next.id,
      input.groupId,
      existing.revision
    )
    projectTaskRevision({ db }, existing, next)
    if (existing.parentTaskId)
      recalculateRollupAncestors(db, input.groupId, existing.parentTaskId, now)
    db.exec('RELEASE bot_task_update')
  } catch (error) {
    db.exec('ROLLBACK TO bot_task_update')
    db.exec('RELEASE bot_task_update')
    throw error
  }
  return readCollaboration(runtime, input.groupId)
}

/** Owner reopens a review task to discuss an additional question with its assignee. */
export function askTaskFollowUp(
  runtime: unknown,
  input: z.infer<typeof BotGroupTaskFollowUpAsk>
): { snapshot: BotGroupCollaborationSnapshot; task: BotGroupTask; previousQuestion?: string } {
  const current = readCollaboration(runtime, input.groupId)
  const task = current.tasks.find((candidate) => candidate.id === input.taskId)
  if (!task) throw new Error('任务不存在或已经删除。')
  if (task.revision !== input.expectedRevision)
    throw new Error('任务已被其他操作更新，请刷新后重试。')
  if (task.status !== 'review') throw new Error('只有待验收的任务可以追加询问负责人。')
  if (!task.assigneeBotId) throw new Error('该任务尚未指派负责人，无法追加询问。')
  const now = Date.now()
  const snapshot = updateTask(runtime, {
    groupId: input.groupId,
    taskId: task.id,
    expectedRevision: task.revision,
    patch: {
      status: 'in_progress',
      ...(task.progressMode === 'rollup' ? {} : { progress: Math.min(task.progress, 90) }),
      followUp: { question: input.question.trim(), askedAt: now, status: 'discussing' }
    } as BotGroupTaskPatch
  })
  return {
    snapshot,
    task: snapshot.tasks.find((candidate) => candidate.id === task.id)!,
    previousQuestion: task.followUp?.question
  }
}

/** Assignee records its decision and returns the task to the owner's review queue. */
export function recordTaskFollowUpDecision(
  runtime: unknown,
  input: z.infer<typeof BotGroupBotTaskFollowUpDecision> & { groupId: string }
): {
  snapshot: BotGroupCollaborationSnapshot
  task: BotGroupTask
  question: string
  leadBotId: string | null
} {
  const current = readCollaboration(runtime, input.groupId)
  const task = current.tasks.find((candidate) => candidate.id === input.taskId)
  if (!task) throw new Error('任务不存在或已经删除。')
  if (task.revision !== input.expectedRevision)
    throw new Error('任务已被其他操作更新，请刷新后重试。')
  if (!task.followUp || task.followUp.status !== 'discussing')
    throw new Error('该任务当前没有等待回复的验收追加询问。')
  const parent = task.parentTaskId
    ? current.tasks.find((entry) => entry.id === task.parentTaskId)
    : undefined
  const leadBotId =
    parent?.assigneeBotId ?? (task.progressMode === 'rollup' ? task.assigneeBotId : null)
  const now = Date.now()
  const db = database(runtime)
  db.exec('SAVEPOINT bot_task_decision')
  try {
    const snapshot = updateTask(runtime, {
      groupId: input.groupId,
      taskId: task.id,
      expectedRevision: task.revision,
      patch: {
        status: 'review',
        ...(task.progressMode === 'rollup' ? {} : { progress: 100 }),
        review: {
          messageId: `task-decision:${task.id}:${task.revision + 1}`,
          operationId: `task-decision:${task.id}:${task.revision + 1}`,
          summary: input.decision.trim(),
          submittedAt: now
        },
        followUp: {
          ...task.followUp,
          status: 'reported',
          decision: input.decision.trim(),
          decidedAt: now,
          ...(leadBotId ? { reportedToBotId: leadBotId } : {})
        }
      } as BotGroupTaskPatch
    })
    const updated = snapshot.tasks.find((candidate) => candidate.id === task.id)!
    appendTeamEvent.call({ db } as never, {
      groupId: input.groupId,
      roomId: null,
      kind: 'decision.recorded',
      actor: { kind: 'bot', ...(input.botId ? { id: input.botId } : {}) },
      entityKind: 'decision',
      entityId: `follow-up:${task.id}:${updated.revision}`,
      entityRevision: updated.revision,
      payload: {
        taskId: task.id,
        taskRevision: updated.revision,
        question: task.followUp.question,
        decision: input.decision.trim(),
        ...(leadBotId ? { reportedToBotId: leadBotId } : {})
      },
      sourceKind: 'decision',
      sourceKey: `decision:task:${task.id}:rev:${updated.revision}:follow-up`,
      createdAt: now
    })
    db.exec('RELEASE bot_task_decision')
    return { snapshot, task: updated, question: task.followUp.question, leadBotId }
  } catch (error) {
    db.exec('ROLLBACK TO bot_task_decision')
    db.exec('RELEASE bot_task_decision')
    throw error
  }
}

/** Bot-authenticated atomic claim: pending → claimed only if the revision and status still match. */
export function atomicClaimTask(
  runtime: unknown,
  groupId: string,
  botId: string,
  taskId: string,
  expectedRevision: number
): BotGroupCollaborationSnapshot {
  const db = database(runtime)
  ensureBotGroupCollaborationTables(db)
  const now = Date.now()
  const before = readCollaboration(runtime, groupId).tasks.find((task) => task.id === taskId)
  db.exec('SAVEPOINT bot_task_claim')
  try {
    const result = db
      .prepare(
        "UPDATE bot_group_tasks SET revision = revision + 1, updated_at = ?, record = json_set(record, '$.assigneeBotId', ?, '$.status', 'claimed', '$.updatedAt', ?, '$.revision', revision + 1) WHERE id = ? AND group_id = ? AND revision = ? AND json_extract(record, '$.status') = 'pending' AND json_extract(record, '$.assigneeBotId') IS NULL"
      )
      .run(now, botId, now, taskId, groupId, expectedRevision)
    if (Number(result.changes) !== 1)
      throw new Error('任务已被其他成员领取、状态已变化或版本过期，请刷新任务池。')
    const claimed = readCollaboration(runtime, groupId).tasks.find((task) => task.id === taskId)!
    appendTeamEvent.call({ db } as never, {
      groupId,
      roomId: null,
      kind: 'task.updated',
      actor: { kind: 'bot', id: botId },
      entityKind: 'task',
      entityId: taskId,
      entityRevision: claimed.revision,
      payload: {
        taskId,
        status: 'claimed',
        previousStatus: before?.status ?? 'pending',
        assigneeBotId: botId,
        progress: claimed.progress,
        changed: {
          status: { from: before?.status ?? 'pending', to: 'claimed' },
          assigneeBotId: { from: null, to: botId }
        }
      },
      sourceKind: 'task',
      sourceKey: `task:${taskId}:rev:${claimed.revision}`,
      createdAt: now
    })
    db.exec('RELEASE bot_task_claim')
    return readCollaboration(runtime, groupId)
  } catch (error) {
    db.exec('ROLLBACK TO bot_task_claim')
    db.exec('RELEASE bot_task_claim')
    throw error
  }
}

/** Owner-only hard delete with optimistic revision check. */
export function deleteTask(
  runtime: unknown,
  input: z.infer<typeof BotGroupTaskDelete>
): BotGroupCollaborationSnapshot {
  const db = database(runtime)
  ensureBotGroupCollaborationTables(db)
  const existing = readCollaboration(runtime, input.groupId).tasks.find(
    (task) => task.id === input.taskId
  )
  if (!existing) throw new Error('任务不存在或已经删除。')
  if (existing.revision !== input.expectedRevision)
    throw new Error('任务已被其他操作更新，请刷新后重试。')
  db.exec('SAVEPOINT bot_task_delete')
  try {
    const result = db
      .prepare('DELETE FROM bot_group_tasks WHERE id = ? AND group_id = ? AND revision = ?')
      .run(input.taskId, input.groupId, input.expectedRevision)
    if (Number(result.changes) !== 1) throw new Error('任务已被其他操作更新，请刷新后重试。')
    const now = Date.now()
    appendTeamEvent.call({ db } as never, {
      groupId: input.groupId,
      roomId: null,
      kind: 'task.deleted',
      actor: { kind: 'system', name: 'task-pool' },
      entityKind: 'task',
      entityId: input.taskId,
      entityRevision: input.expectedRevision,
      payload: {
        taskId: input.taskId,
        title: existing.title,
        previousStatus: existing.status,
        deletedRevision: input.expectedRevision
      },
      sourceKind: 'task',
      sourceKey: `task:${input.taskId}:deleted:rev:${input.expectedRevision}`,
      createdAt: now
    })
    if (existing.parentTaskId)
      recalculateRollupAncestors(db, input.groupId, existing.parentTaskId, now)
    touchCollaborationGroup(db, input.groupId, now)
    db.exec('RELEASE bot_task_delete')
    return readCollaboration(runtime, input.groupId)
  } catch (error) {
    db.exec('ROLLBACK TO bot_task_delete')
    db.exec('RELEASE bot_task_delete')
    throw error
  }
}

export async function stopTask(
  runtime: { getOrchestrationDb(): OrchestrationDb },
  stopBot: (groupId: string, botId: string) => Promise<unknown>,
  input: z.infer<typeof BotGroupTaskStop>
): Promise<BotGroupCollaborationSnapshot> {
  const current = readCollaboration(runtime, input.groupId)
  const task = current.tasks.find((value) => value.id === input.taskId)
  if (!task) throw new Error('任务不存在或已经删除。')
  if (task.revision !== input.expectedRevision)
    throw new Error('任务已被其他操作更新，请刷新后重试。')
  if (!task.assigneeBotId || !['claimed', 'in_progress', 'blocked'].includes(task.status))
    throw new Error('只有已领取或执行中的任务可以停止。')
  if (['claimed', 'in_progress'].includes(task.status)) {
    try {
      await stopBot(input.groupId, task.assigneeBotId)
    } catch {}
  }
  return updateTask(runtime, {
    groupId: input.groupId,
    taskId: input.taskId,
    expectedRevision: task.revision,
    patch: { status: 'stopped' }
  })
}

function normalizeTemplateTags(tags: readonly string[]): string[] {
  const seen = new Set<string>()
  const normalized: string[] = []
  for (const raw of tags) {
    const tag = raw.trim().replace(/^#+/, '').slice(0, 16)
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    normalized.push(tag)
    if (normalized.length >= 5) break
  }
  return normalized
}

function touchCollaborationGroup(db: Db, groupId: string, at: number): void {
  db.prepare(
    'INSERT INTO bot_group_collaboration_stamps(group_id, updated_at) VALUES (?, ?) ON CONFLICT(group_id) DO UPDATE SET updated_at = MAX(updated_at, excluded.updated_at)'
  ).run(groupId, at)
}

/** Owner-authored upsert with optimistic revision checks; every template is scoped to exactly one group. */
export function savePromptTemplate(
  runtime: unknown,
  input: z.infer<typeof BotGroupPromptTemplateSave>
): BotGroupCollaborationSnapshot {
  const db = database(runtime)
  ensureBotGroupCollaborationTables(db)
  const current = readCollaboration(runtime, input.groupId)
  const now = Date.now()
  const fields = {
    title: input.title.trim(),
    content: input.content.trim(),
    tags: normalizeTemplateTags(input.tags),
    pinned: input.pinned
  }
  if (!fields.title || !fields.content) throw new Error('模板标题和内容不能为空。')
  if (input.templateId) {
    if (!input.expectedRevision) throw new Error('编辑模板时必须提供版本号。')
    const existing = current.templates.find((template) => template.id === input.templateId)
    if (!existing) throw new Error('本群模板不存在或已经被删除。')
    if (existing.revision !== input.expectedRevision)
      throw new Error('模板已被其他操作更新，请刷新后重试。')
    const next: BotGroupPromptTemplate = {
      ...existing,
      ...fields,
      revision: existing.revision + 1,
      updatedAt: now
    }
    const result = db
      .prepare(
        'UPDATE bot_group_prompt_templates SET revision = ?, record = ?, updated_at = ? WHERE id = ? AND group_id = ? AND revision = ?'
      )
      .run(next.revision, JSON.stringify(next), now, next.id, input.groupId, existing.revision)
    if (Number(result.changes) !== 1) throw new Error('模板已被其他操作更新，请刷新后重试。')
  } else {
    const template: BotGroupPromptTemplate = {
      id: randomUUID(),
      groupId: input.groupId,
      revision: 1,
      ...fields,
      createdAt: now,
      updatedAt: now
    }
    const ordinalRow = db
      .prepare(
        'SELECT COALESCE(MAX(ordinal), 0) AS ordinal FROM bot_group_prompt_templates WHERE group_id = ?'
      )
      .get(input.groupId) as { ordinal?: number } | undefined
    const ordinal = Number(ordinalRow?.ordinal ?? 0) + 1
    db.prepare(
      'INSERT INTO bot_group_prompt_templates(id, group_id, ordinal, revision, record, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(template.id, input.groupId, ordinal, template.revision, JSON.stringify(template), now)
  }
  touchCollaborationGroup(db, input.groupId, now)
  return readCollaboration(runtime, input.groupId)
}

/** Owner-only delete with revision check; a deleted template never crosses into another group. */
export function deletePromptTemplate(
  runtime: unknown,
  input: z.infer<typeof BotGroupPromptTemplateDelete>
): BotGroupCollaborationSnapshot {
  const db = database(runtime)
  ensureBotGroupCollaborationTables(db)
  const existing = readCollaboration(runtime, input.groupId).templates.find(
    (template) => template.id === input.templateId
  )
  if (!existing) throw new Error('本群模板不存在或已经被删除。')
  if (existing.revision !== input.expectedRevision)
    throw new Error('模板已被其他操作更新，请刷新后重试。')
  const result = db
    .prepare(
      'DELETE FROM bot_group_prompt_templates WHERE id = ? AND group_id = ? AND revision = ?'
    )
    .run(input.templateId, input.groupId, input.expectedRevision)
  if (Number(result.changes) !== 1) throw new Error('模板已被其他操作更新，请刷新后重试。')
  touchCollaborationGroup(db, input.groupId, Date.now())
  return readCollaboration(runtime, input.groupId)
}

export function savePublicCard(
  runtime: unknown,
  input: {
    botId: string
    specialties: string
    responsibilities: string
    avoid: string
    skills: string[]
    workDirectories: string[]
  }
): BotPublicCard {
  const db = database(runtime)
  ensureBotGroupCollaborationTables(db)
  const now = Date.now()
  const empty =
    !input.specialties.trim() &&
    !input.responsibilities.trim() &&
    !input.avoid.trim() &&
    input.skills.length === 0 &&
    input.workDirectories.length === 0
  if (empty) {
    db.prepare('DELETE FROM bot_public_cards WHERE bot_id = ?').run(input.botId)
    return { ...input, updatedAt: now }
  }
  const card: BotPublicCard = {
    botId: input.botId,
    specialties: input.specialties.trim(),
    responsibilities: input.responsibilities.trim(),
    avoid: input.avoid.trim(),
    skills: input.skills.map((value) => value.trim()).filter(Boolean),
    workDirectories: input.workDirectories.map((value) => value.trim()).filter(Boolean),
    updatedAt: now
  }
  db.prepare(
    'INSERT INTO bot_public_cards(bot_id, record, updated_at) VALUES (?, ?, ?) ON CONFLICT(bot_id) DO UPDATE SET record=excluded.record, updated_at=excluded.updated_at'
  ).run(input.botId, JSON.stringify(card), now)
  return card
}

export function markCardsDelivered(
  runtime: unknown,
  groupId: string,
  botIds: string[],
  cardsHash: string
): void {
  const db = database(runtime)
  ensureBotGroupCollaborationTables(db)
  const now = Date.now()
  const statement = db.prepare(
    'INSERT INTO bot_group_card_deliveries(group_id, bot_id, cards_hash, delivered_at) VALUES (?, ?, ?, ?) ON CONFLICT(group_id, bot_id) DO UPDATE SET cards_hash=excluded.cards_hash, delivered_at=excluded.delivered_at'
  )
  for (const botId of botIds) statement.run(groupId, botId, cardsHash, now)
}
