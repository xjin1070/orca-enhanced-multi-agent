import { useSyncExternalStore } from 'react'

export const BOT_GROUP_WORKFLOW_MODES = ['discuss', 'lead', 'claim', 'arena', 'strict'] as const
export type BotGroupWorkflowMode = (typeof BOT_GROUP_WORKFLOW_MODES)[number]
export type BotGroupAssignmentStatus = 'pending' | 'running' | 'finished'
export type BotGroupWorkflowAssignment = {
  taskId: string
  title: string
  status: BotGroupAssignmentStatus
  assignedAt: number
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
  text: string
): void {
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
