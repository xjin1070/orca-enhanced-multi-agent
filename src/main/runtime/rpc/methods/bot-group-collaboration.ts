import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import type {
  BotGroupAnnouncement,
  BotGroupAnnouncementAttachment,
  BotGroupAnnouncementRead,
  BotGroupCollaborationSnapshot,
  BotGroupTask,
  BotGroupTaskPatch,
  BotGroupTaskStatus
} from '../../../../shared/bots/bot-group-collaboration'
import type {
  BotGroupAnnouncementPublish,
  BotGroupAnnouncementAck,
  BotGroupTaskCreate,
  BotGroupTaskUpdate,
  BotGroupTaskStop
} from '../../../../shared/bots/bot-group-collaboration'

type Db = OrchestrationDb['db']
type RuntimeWithDb = { getOrchestrationDb(): OrchestrationDb }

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
  const totalWeight = tasks.reduce((sum, task) => sum + task.weight, 0)
  const weighted = tasks.reduce(
    (sum, task) =>
      sum +
      task.weight * (task.status === 'done' ? 100 : task.status === 'canceled' ? 0 : task.progress),
    0
  )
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

export function publishAnnouncement(
  runtime: unknown,
  input: BotGroupAnnouncementPublish,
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
  db.prepare(
    'INSERT INTO bot_group_announcements(group_id, version, record, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(group_id) DO UPDATE SET version=excluded.version, record=excluded.record, updated_at=excluded.updated_at'
  ).run(input.groupId, announcement.version, JSON.stringify(announcement), announcement.publishedAt)
  return announcement
}

export function acknowledgeAnnouncement(
  runtime: unknown,
  input: BotGroupAnnouncementAck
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
  done: ['in_progress', 'canceled'],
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
  input: BotGroupTaskCreate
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
    weight: input.weight ?? 1,
    priority: input.priority ?? 'normal',
    parentTaskId: input.parentTaskId ?? null,
    createdAt: now,
    updatedAt: now
  }
  const ordinal =
    current.tasks.reduce((max, value) => Math.max(max, Number.parseInt(value.id, 10) || 0), 0) + 1
  db.prepare(
    'INSERT INTO bot_group_tasks(id, group_id, ordinal, revision, record, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(task.id, input.groupId, ordinal, task.revision, JSON.stringify(task), now)
  return readCollaboration(runtime, input.groupId)
}

export function updateTask(
  runtime: unknown,
  input: BotGroupTaskUpdate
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
  const next: BotGroupTask = {
    ...existing,
    ...patch,
    revision: existing.revision + 1,
    updatedAt: Date.now()
  }
  if (patch.assigneeBotId === null && next.status === 'claimed') next.status = 'pending'
  if (patch.assigneeBotId && next.status === 'pending') next.status = 'claimed'
  if (next.status === 'done') {
    next.progress = 100
    next.completedAt = next.updatedAt
  }
  if (next.status === 'stopped') next.stoppedAt = next.updatedAt
  next.progress = Math.max(0, Math.min(100, next.progress))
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
  return readCollaboration(runtime, input.groupId)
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
  const result = db
    .prepare(
      "UPDATE bot_group_tasks SET revision = revision + 1, updated_at = ?, record = json_set(record, '$.assigneeBotId', ?, '$.status', 'claimed', '$.updatedAt', ?, '$.revision', revision + 1) WHERE id = ? AND group_id = ? AND revision = ? AND json_extract(record, '$.status') = 'pending' AND json_extract(record, '$.assigneeBotId') IS NULL"
    )
    .run(now, botId, now, taskId, groupId, expectedRevision)
  if (Number(result.changes) !== 1)
    throw new Error('任务已被其他成员领取、状态已变化或版本过期，请刷新任务池。')
  return readCollaboration(runtime, groupId)
}

export async function stopTask(
  runtime: { getOrchestrationDb(): OrchestrationDb },
  stopBot: (groupId: string, botId: string) => Promise<unknown>,
  input: BotGroupTaskStop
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
