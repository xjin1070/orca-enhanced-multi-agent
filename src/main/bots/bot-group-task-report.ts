import type { Bot } from '../../shared/bot-types'
import type { BotGroup } from '../../shared/bots/bot-group'
import type { BotGroupTask } from '../../shared/bots/bot-group-collaboration'
import type { BotGroupRuntime } from './bot-group-runtime'

const STATUS_LABEL: Record<string, string> = {
  pending: '待认领',
  claimed: '已领取',
  in_progress: '进行中',
  blocked: '等待依赖',
  review: '待主人验收',
  done: '已完成',
  stopped: '已停止',
  failed: '失败',
  canceled: '已取消'
}

export type BotGroupTaskReportKind = 'assigned' | 'progress'

/** Visible room report text for a task assignment or a Bot's progress update. */
export function formatBotGroupTaskReport(input: {
  kind: BotGroupTaskReportKind
  task: Pick<BotGroupTask, 'id' | 'title' | 'status' | 'progress' | 'revision'>
  actorName: string
  assigneeName?: string | null
}): string {
  const { kind, task, actorName, assigneeName } = input
  const status = STATUS_LABEL[task.status] ?? task.status
  if (kind === 'assigned') {
    return [
      '〔任务派发〕',
      `${actorName} 已将「${task.title}」分配给 ${assigneeName ?? '待认领成员'}。`,
      `状态：${status} · 进度：${task.progress}% · 任务 ID：${task.id}`,
      '负责人请用 orca bot tasks 查看任务，执行中通过 orca bot task update 回写状态与进度；进度会自动在这里上报。'
    ].join('\n')
  }
  return [
    '〔任务进度上报〕',
    `${actorName}：${task.title}`,
    `状态：${status} · 进度：${task.progress}% · revision ${task.revision}`,
    `任务 ID：${task.id}`
  ].join('\n')
}

/** Append a bot-authored task report once per task revision, so it appears in the group timeline. */
export function appendBotGroupTaskReport(input: {
  groups: BotGroupRuntime
  group: BotGroup
  bot: Bot
  sessionId: string
  task: BotGroupTask
  kind: BotGroupTaskReportKind
  assigneeName?: string | null
}): boolean {
  const { groups, group, bot, sessionId, task, kind, assigneeName } = input
  const reportKey = `task-report:${kind}:${task.id}:${task.revision}`
  if (groups.store.message(reportKey)) return false
  const text = formatBotGroupTaskReport({ kind, task, actorName: bot.name, assigneeName })
  groups.store.append({
    id: reportKey,
    groupId: group.id,
    author: { kind: 'bot', id: bot.id, name: bot.name },
    text,
    createdAt: Date.now(),
    turns: [
      {
        operationId: reportKey,
        botId: bot.id,
        botName: bot.name,
        avatar: bot.avatar,
        ...(bot.avatarColor ? { avatarColor: bot.avatarColor } : {}),
        ...(bot.avatarOutfit ? { avatarOutfit: bot.avatarOutfit } : {}),
        agent: bot.agent,
        sessionId,
        reply: text,
        outcome: 'success' as const,
        durationMs: 0
      }
    ]
  })
  groups.changed(group.id)
  return true
}
