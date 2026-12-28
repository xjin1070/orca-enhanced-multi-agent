import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/groups/bot-group'
import type {
  BotGroupTask,
  BotGroupTaskReviewArtifact
} from '../../shared/bots/bot-group-collaboration'
import type { BotGroupRuntime } from './groups/bot-group-runtime'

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

/** The member's own room, so a report made by a thread seat stays in that thread. */
function taskReportThreadId(group: BotGroup, sessionId: string): string | undefined {
  return (group.threads ?? []).find((thread) =>
    thread.members.some((member) => member.sessionId === sessionId)
  )?.id
}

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
      '负责人请用 orca bot tasks 查看任务，执行中通过 orca bot task update 回写状态与进度；提交验收时先写详细 Markdown 报告，再用 --status review --delivery-file <报告.md> 并重复 --artifact <文件或目录> 附上关联交付物；完整报告会展示在群里和任务卡「验收详情」中。进度会自动在这里上报。'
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
  if (groups.store.message(reportKey)) {
    return false
  }
  const text = formatBotGroupTaskReport({ kind, task, actorName: bot.name, assigneeName })
  const threadId = taskReportThreadId(group, sessionId)
  groups.store.append({
    id: reportKey,
    groupId: group.id,
    ...(threadId ? { threadId } : {}),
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

export function formatBotGroupTaskDecisionReport(input: {
  task: Pick<BotGroupTask, 'id' | 'title' | 'revision'>
  botName: string
  question: string
  decision: string
  leadName: string | null
}): string {
  const mention = input.leadName ? `@${input.leadName} ` : ''
  return [
    `${mention}〔追加询问 · 决策上报〕`,
    `任务：${input.task.title}`,
    `负责人：${input.botName}`,
    `用户追加询问：${input.question}`,
    `负责人决策：${input.decision}`,
    input.leadName
      ? `${input.leadName} 请据此跟进：判断是否需要安排新的子任务或调整原方案，并在群里同步结论。`
      : '请主 Agent 据此跟进并同步结论。',
    `任务 ID：${input.task.id} · revision ${input.task.revision}`
  ].join('\n')
}

/** Append the assignee's decision as a bot-authored group reply that mentions the lead Agent. */
export function appendBotGroupTaskDecisionReport(input: {
  groups: BotGroupRuntime
  group: BotGroup
  bot: Bot
  sessionId: string
  task: BotGroupTask
  question: string
  decision: string
  leadName: string | null
}): BotGroupMessage {
  const { groups, group, bot, sessionId, task, question, decision, leadName } = input
  const reportKey = `task-decision:${task.id}:${task.revision}`
  const threadId = taskReportThreadId(group, sessionId)
  const text = formatBotGroupTaskDecisionReport({
    task,
    botName: bot.name,
    question,
    decision,
    leadName
  })
  const stored = groups.store.append({
    id: reportKey,
    groupId: group.id,
    ...(threadId ? { threadId } : {}),
    author: { kind: 'bot', id: bot.id, name: bot.name },
    fromReports: true,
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
  return stored
}

/** The visible reply key used for a task's review submission at a given revision. */
export function botGroupTaskReviewReportKey(taskId: string, revision: number): string {
  return `task-review:${taskId}:${revision}`
}

/** Append the assignee's detailed delivery summary as the exact content the owner reviews. */
export function appendBotGroupTaskReviewReport(input: {
  groups: BotGroupRuntime
  group: BotGroup
  bot: Bot
  sessionId: string
  task: BotGroupTask
  delivery: string
  artifacts?: BotGroupTaskReviewArtifact[]
}): BotGroupMessage {
  const { groups, group, bot, sessionId, task, delivery, artifacts = [] } = input
  const reportKey = botGroupTaskReviewReportKey(task.id, task.revision)
  const threadId = taskReportThreadId(group, sessionId)
  const artifactLines = artifacts.map((artifact) => {
    const label = artifact.kind === 'directory' ? '目录' : artifact.kind === 'url' ? '链接' : '文件'
    return `- ${label}：\`${artifact.path}\``
  })
  const text = [
    '〔提交验收〕',
    `${bot.name} 已完成「${task.title}」并提交给主人验收。`,
    '',
    '**交付内容与验证结果**',
    '',
    delivery,
    ...(artifactLines.length > 0 ? ['', '**关联文件与链接**', '', ...artifactLines] : []),
    '',
    `任务 ID：${task.id} · revision ${task.revision} · 进度 ${task.progress}%`,
    '主人可在任务池展开「验收详情」查看完整报告与关联文件，或点击「定位验收内容」回到这条回复。'
  ].join('\n')
  const stored = groups.store.append({
    id: reportKey,
    groupId: group.id,
    ...(threadId ? { threadId } : {}),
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
  return stored
}
