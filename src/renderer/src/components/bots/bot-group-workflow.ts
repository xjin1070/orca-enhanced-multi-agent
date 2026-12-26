import { useSyncExternalStore } from 'react'
import type {
  BotGroupTask,
  BotGroupTaskStatus
} from '../../../../shared/bots/bot-group-collaboration'

export const BOT_GROUP_WORKFLOW_MODES = ['discuss', 'lead', 'claim', 'arena', 'strict'] as const
export type BotGroupWorkflowMode = (typeof BOT_GROUP_WORKFLOW_MODES)[number]
export type BotGroupAssignmentStatus = 'pending' | 'running' | 'finished'
export type BotGroupWorkflowAssignment = {
  taskId: string
  title: string
  status: BotGroupAssignmentStatus
  assignedAt: number
  /** Durable backend task fields when this assignment is backed by the group task pool. */
  poolTaskId?: string
  revision?: number
  progress?: number
  poolStatus?: BotGroupTaskStatus
  parentTaskId?: string | null
}
export type BotGroupWorkflowConfig = {
  mode: BotGroupWorkflowMode
  leadBotId: string | null
  /** Prompt policy: let each member use its provider-native child agents. Strict defaults off to protect budget. */
  allowSubagents?: boolean
}
export type BotGroupWorkflowState = {
  groupId: string
  config: BotGroupWorkflowConfig
  assignments: Readonly<Record<string, BotGroupWorkflowAssignment>>
}
export const BOT_GROUP_WORKFLOW_LABELS: Record<BotGroupWorkflowMode, string> = {
  discuss: '自由讨论',
  lead: '主 Agent 统筹',
  claim: '成员自主认领',
  arena: '并行评比',
  strict: '严格省流'
}
export const BOT_GROUP_ACTION_LABELS: Record<BotGroupWorkflowMode, string> = {
  discuss: '发送到群聊',
  lead: '发送给主 Agent',
  claim: '发布到任务池',
  arena: '发起并行评比',
  strict: '严格省流发送'
}
export const BOT_GROUP_ASSIGNMENT_STATUS_LABELS: Record<BotGroupAssignmentStatus, string> = {
  pending: '待开始',
  running: '进行中',
  finished: '已结束'
}

const STORAGE_KEY = 'agent-collaboration-workflow-modes-v1'
const DEFAULT_CONFIG: BotGroupWorkflowConfig = { mode: 'discuss', leadBotId: null }
const states = new Map<string, BotGroupWorkflowState>()
const listeners = new Set<() => void>()
let loaded = false

function isMode(value: unknown): value is BotGroupWorkflowMode {
  return (
    typeof value === 'string' && (BOT_GROUP_WORKFLOW_MODES as readonly string[]).includes(value)
  )
}

function load(): void {
  if (loaded) return
  loaded = true
  try {
    if (typeof localStorage === 'undefined') return
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
    for (const [groupId, raw] of Object.entries(parsed)) {
      if (!raw || typeof raw !== 'object') continue
      const config = raw as { mode?: unknown; leadBotId?: unknown }
      if (!isMode(config.mode)) continue
      states.set(groupId, {
        groupId,
        config: {
          mode: config.mode,
          leadBotId: typeof config.leadBotId === 'string' ? config.leadBotId : null
        },
        assignments: {}
      })
    }
  } catch {}
}

function persist(): void {
  try {
    if (typeof localStorage === 'undefined') return
    const configs: Record<string, BotGroupWorkflowConfig> = {}
    for (const [groupId, state] of states) configs[groupId] = state.config
    localStorage.setItem(STORAGE_KEY, JSON.stringify(configs))
  } catch {}
}

function emit(): void {
  for (const listener of listeners) listener()
}
export function subscribeBotGroupWorkflow(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function botGroupWorkflowState(groupId: string): BotGroupWorkflowState {
  load()
  const existing = states.get(groupId)
  if (existing) return existing
  const initial: BotGroupWorkflowState = { groupId, config: DEFAULT_CONFIG, assignments: {} }
  states.set(groupId, initial)
  return initial
}

export function useBotGroupWorkflow(
  groupId: string | null | undefined
): BotGroupWorkflowState | undefined {
  return useSyncExternalStore(
    subscribeBotGroupWorkflow,
    () => (groupId ? botGroupWorkflowState(groupId) : undefined),
    () => undefined
  )
}

export function setBotGroupWorkflowMode(
  groupId: string,
  mode: BotGroupWorkflowMode,
  leadBotId: string | null = null
): void {
  const current = botGroupWorkflowState(groupId)
  const nextLead = leadBotId ?? current.config.leadBotId
  states.set(groupId, {
    groupId,
    config: {
      mode,
      leadBotId: mode === 'lead' || mode === 'strict' ? nextLead : null,
      ...(mode === 'strict' ? { allowSubagents: false } : {})
    },
    assignments: {}
  })
  persist()
  emit()
}

export function setBotGroupAllowSubagents(groupId: string, allow: boolean): void {
  const current = botGroupWorkflowState(groupId)
  states.set(groupId, { ...current, config: { ...current.config, allowSubagents: allow } })
  persist()
  emit()
}

export function setBotGroupLeadAgent(groupId: string, botId: string | null): void {
  const current = botGroupWorkflowState(groupId)
  states.set(groupId, {
    ...current,
    config: { ...current.config, leadBotId: botId },
    assignments: {}
  })
  persist()
  emit()
}

function shortBrief(text: string): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  return compact.length > 42 ? `${compact.slice(0, 41)}…` : compact
}

export type BotGroupWorkflowPoolTask = Pick<
  BotGroupTask,
  | 'id'
  | 'revision'
  | 'title'
  | 'status'
  | 'assigneeBotId'
  | 'progress'
  | 'parentTaskId'
  | 'createdAt'
>

export type BotGroupWorkflowTaskDraft = {
  title: string
  description: string
  assigneeBotId: string | null
  progressMode?: 'rollup'
}

/** Durable tasks are created for member-claim and lead-coordination sends; commands and other modes are not tasks. */
export function botGroupWorkflowTaskDraft(
  config: BotGroupWorkflowConfig,
  text: string
): BotGroupWorkflowTaskDraft | null {
  const trimmed = text.trim()
  if (!trimmed || trimmed.startsWith('/')) return null
  if (config.mode !== 'claim' && config.mode !== 'lead') return null
  if (config.mode === 'lead' && !config.leadBotId) return null
  const compact = trimmed.replace(/\s+/g, ' ')
  const prefix = config.mode === 'lead' ? '统筹：' : ''
  return {
    title: prefix + compact.slice(0, 200 - prefix.length),
    description: trimmed.slice(0, 10000),
    assigneeBotId: config.mode === 'lead' ? config.leadBotId : null,
    ...(config.mode === 'lead' ? { progressMode: 'rollup' as const } : {})
  }
}

function assignmentStatus(status: BotGroupTaskStatus): BotGroupAssignmentStatus {
  if (status === 'in_progress' || status === 'blocked') return 'running'
  if (
    status === 'review' ||
    status === 'done' ||
    status === 'stopped' ||
    status === 'failed' ||
    status === 'canceled'
  )
    return 'finished'
  return 'pending'
}

/** Project durable tasks into the one-assignment-per-Bot summary used by the collaboration sidebar. */
export function workflowAssignmentsFromPoolTasks(
  tasks: readonly BotGroupWorkflowPoolTask[]
): Record<string, BotGroupWorkflowAssignment> {
  const rank: Record<BotGroupAssignmentStatus, number> = { running: 0, pending: 1, finished: 2 }
  const assignments: Record<string, BotGroupWorkflowAssignment> = {}
  for (const task of tasks) {
    if (!task.assigneeBotId) continue
    const status = assignmentStatus(task.status)
    const next: BotGroupWorkflowAssignment = {
      taskId: task.id,
      title: task.title,
      status,
      assignedAt: task.createdAt,
      poolTaskId: task.id,
      revision: task.revision,
      progress: task.progress,
      poolStatus: task.status,
      parentTaskId: task.parentTaskId
    }
    const existing = assignments[task.assigneeBotId]
    if (!existing || rank[next.status] < rank[existing.status]) {
      assignments[task.assigneeBotId] = next
    }
  }
  return assignments
}

/** Pool-backed assignments use the durable task lifecycle, never the generic local pending/running/finished wording. */
export function botGroupAssignmentDisplayLabel(assignment: BotGroupWorkflowAssignment): string {
  switch (assignment.poolStatus) {
    case 'pending':
      return '待认领'
    case 'claimed':
      return '已领取'
    case 'in_progress':
      return '进行中'
    case 'blocked':
      return '等待依赖'
    case 'review':
      return '待验收'
    case 'done':
      return '已完成'
    case 'stopped':
      return '已停止'
    case 'failed':
      return '失败'
    case 'canceled':
      return '已取消'
    default:
      return BOT_GROUP_ASSIGNMENT_STATUS_LABELS[assignment.status]
  }
}

export function workflowTaskPoolNotice(
  task: BotGroupWorkflowPoolTask,
  config: BotGroupWorkflowConfig,
  leadName?: string
): string {
  if (config.mode === 'claim') {
    return [
      '〔本群任务池 · 已自动登记〕',
      `任务：${task.title}`,
      `taskId：${task.id} · revision：${task.revision} · 状态：待认领`,
      '请先运行 orca bot tasks 查看任务池。愿意负责的成员运行：',
      `orca bot task claim --task ${task.id} --revision ${task.revision}`,
      '同一任务只能被一个成员原子认领；认领失败的成员不要重复执行，可协助其他已认领任务。',
      '认领后开始执行：orca bot task update --task <taskId> --revision <最新revision> --status in_progress --progress 5',
      '执行中回写进度：orca bot task update --task <taskId> --revision <最新revision> --status in_progress --progress <0-100>',
      '提交验收：orca bot task update --task <taskId> --revision <最新revision> --status review --progress 95 --delivery "交付摘要、关键文件或链接、验证结果与复现命令"。--delivery 会生成群内验收内容，主人可一键定位。',
      '每次更新 revision 都会增加；下一次更新前先运行 orca bot tasks 读取最新 revision。',
      '〔任务池指令结束〕'
    ].join('\n')
  }
  return [
    '〔本群任务池 · 主 Agent 统筹〕',
    `统筹任务：${task.title}`,
    `taskId：${task.id} · revision：${task.revision} · 负责人：${leadName ?? config.leadBotId ?? '主 Agent'}`,
    `${leadName ?? '主 Agent'}，请先运行 orca bot tasks 查看此任务，然后自动把工作拆成可执行子任务并写入任务池：`,
    `orca bot task create --parent ${task.id} --title "子任务标题" --description "说明与验收标准" --assignee "成员名或Bot ID"`,
    '只为确实需要执行的工作创建子任务，避免重复和过细拆分；省略 --assignee 时子任务进入待认领，指定成员时自动成为已领取。',
    '子任务负责人用 orca bot tasks 查看、用 orca bot task update 回写 in_progress / blocked / review 和 progress；只有主人最终验收 done。',
    '统筹任务的进度由子任务按权重自动汇总，不能手动填写 --progress；主 Agent 只需跟踪子任务并在必要时更新统筹任务状态。',
    `开始统筹：orca bot task update --task ${task.id} --revision <最新revision> --status in_progress`,
    `所有子任务完成后提交验收：orca bot task update --task ${task.id} --revision <最新revision> --status review --delivery "最终交付摘要、文件或链接、验证结果"；--delivery 会生成主人可一键定位的验收内容，仍有子任务未完成时后端会拒绝。`,
    '〔任务池指令结束〕'
  ].join('\n')
}

export function reconcileBotGroupWorkflowTasks(
  groupId: string,
  tasks: readonly BotGroupWorkflowPoolTask[]
): void {
  const current = botGroupWorkflowState(groupId)
  if (current.config.mode !== 'claim' && current.config.mode !== 'lead') return
  const assignments = workflowAssignmentsFromPoolTasks(tasks)
  if (JSON.stringify(assignments) === JSON.stringify(current.assignments)) return
  states.set(groupId, { ...current, assignments })
  emit()
}

/**
 * Prototype dispatch: annotate the room message so members know the requested collaboration convention,
 * and seed the right-side assignment cards. This is renderer-side routing guidance, not a durable
 * server-side task scheduler or filesystem isolation layer.
 */
export function botGroupWorkflowAllowsSubagents(config: BotGroupWorkflowConfig): boolean {
  return config.allowSubagents ?? config.mode !== 'strict'
}

export function workflowOutgoingText(
  config: BotGroupWorkflowConfig,
  botNames: Readonly<Record<string, string>>,
  text: string
): string {
  if (/^\s*\//.test(text)) return text
  // A single designated responder must not be bypassed by @mentions typed into the original draft.
  if ((config.mode === 'lead' || config.mode === 'strict') && config.leadBotId) {
    const selectedName = botNames[config.leadBotId]
    if (selectedName) {
      let sanitized = text.replace(/@everyone\b/gi, 'everyone')
      for (const [id, name] of Object.entries(botNames)) {
        if (id === config.leadBotId || !name) continue
        const pattern = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        sanitized = sanitized.replace(new RegExp('@' + pattern, 'gi'), name)
      }
      text = sanitized
    }
  }
  const allowChildren = botGroupWorkflowAllowsSubagents(config)
  const childHint = allowChildren
    ? '可调用自己的原生子 Agent 并行处理子任务，结果由你核验并代表你汇报。'
    : ''
  if (config.mode === 'lead' && config.leadBotId) {
    const lead = botNames[config.leadBotId]
    if (!lead) return text
    return `@${lead} 〔主 Agent 统筹〕请先拆解任务、明确负责人和交付顺序，协调成员完成后验收并汇总给主人。${childHint}\n${text}`
  }
  if (config.mode === 'claim')
    return `@everyone 〔成员自主认领〕请先说明你准备认领的部分并避免重复工作，完成后汇报交付物和状态。${childHint}\n${text}`
  if (config.mode === 'arena')
    return `@everyone 〔并行评比〕请各自独立完成同一任务，提交方案、成品文件和验证结果，供主人比较后选择。${childHint}\n${text}`
  if (config.mode === 'strict' && config.leadBotId) {
    const target = botNames[config.leadBotId]
    if (target) {
      if (allowChildren)
        return `@${target} 〔严格省流·允许子Agent〕只由你对外回答，不把任务转交其他群成员、不@其他成员；可调用你自己的原生子 Agent 处理子任务，结果由你核验并代表你汇报。不要探索性读取、重复验证或过程汇报；仅执行必要的最少工具调用，用最短的准确答案回复：\n${text}`
      return `@${target} 〔严格省流〕只由你直接回答，不转交、不@其他成员。不要探索性读取、重复验证或过程汇报；仅执行必要的最少工具调用，用最短的准确答案回复：\n${text}`
    }
  }
  return text
}

export function recordBotGroupWorkflowDispatch(
  groupId: string,
  config: BotGroupWorkflowConfig,
  memberIds: readonly string[],
  text: string,
  poolTask?: BotGroupWorkflowPoolTask | null
): void {
  if (poolTask) {
    states.set(groupId, {
      groupId,
      config,
      assignments: workflowAssignmentsFromPoolTasks([poolTask])
    })
    emit()
    return
  }
  if (config.mode === 'discuss') return
  const title = shortBrief(text)
  if (!title) return
  const assignedAt = Date.now()
  const assignments: Record<string, BotGroupWorkflowAssignment> = {}
  if (config.mode === 'lead' || config.mode === 'strict') {
    if (!config.leadBotId || !memberIds.includes(config.leadBotId)) return
    assignments[config.leadBotId] = {
      taskId: `run-${assignedAt}`,
      title: `${config.mode === 'strict' ? '省流执行' : '统筹'}：${title}`,
      status: 'pending',
      assignedAt
    }
  } else {
    for (const botId of memberIds) {
      assignments[botId] = {
        taskId: `run-${assignedAt}`,
        title: `${config.mode === 'arena' ? '独立方案' : '待认领'}：${title}`,
        status: 'pending',
        assignedAt
      }
    }
  }
  states.set(groupId, { groupId, config, assignments })
  emit()
}

/** Observe member session activity only: pending→running when it starts, running→finished when the session settles. */
export function reconcileBotGroupWorkflow(
  groupId: string,
  workingByBot: ReadonlyMap<string, boolean>
): void {
  const current = botGroupWorkflowState(groupId)
  let changed = false
  const assignments: Record<string, BotGroupWorkflowAssignment> = { ...current.assignments }
  for (const [botId, task] of Object.entries(assignments)) {
    // Durable task status is authoritative; a session going idle does not finish its task.
    if (task.poolTaskId) continue
    const working = workingByBot.get(botId)
    if (working === undefined) continue
    if (working && task.status === 'pending') {
      assignments[botId] = { ...task, status: 'running' }
      changed = true
    } else if (!working && task.status === 'running') {
      assignments[botId] = { ...task, status: 'finished' }
      changed = true
    }
  }
  if (changed) {
    states.set(groupId, { ...current, assignments })
    emit()
  }
}

export function resetBotGroupWorkflowStoreForTests(): void {
  states.clear()
  listeners.clear()
  loaded = false
}
