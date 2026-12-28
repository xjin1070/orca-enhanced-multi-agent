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
  /** Canonical lead selection in pick order. The first entry is the primary coordinator and the sole strict executor. */
  leadBotIds: string[]
  /** Compatibility mirror of leadBotIds[0] ?? null for single-lead readers; always kept in sync on load and writes. */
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
export const BOT_GROUP_WORKFLOW_STORAGE_KEY = STORAGE_KEY
const states = new Map<string, BotGroupWorkflowState>()
const listeners = new Set<() => void>()
let loaded = false

function isMode(value: unknown): value is BotGroupWorkflowMode {
  return (
    typeof value === 'string' && (BOT_GROUP_WORKFLOW_MODES as readonly string[]).includes(value)
  )
}

/** Deduplicate bot ids while preserving selection order; non-string, blanks and repeats are dropped. */
function normalizeLeadBotIds(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  const seen = new Set<string>()
  const ids: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.trim().length === 0 || seen.has(entry)) {
      continue
    }
    seen.add(entry)
    ids.push(entry)
  }
  return ids
}

/** Build the canonical config shape; the legacy leadBotId mirror always follows the first canonical bot id. */
function withLeadBotIds(
  config: Omit<BotGroupWorkflowConfig, 'leadBotIds' | 'leadBotId'>,
  leadBotIds: unknown
): BotGroupWorkflowConfig {
  const ids = normalizeLeadBotIds(leadBotIds)
  return { ...config, leadBotIds: ids, leadBotId: ids[0] ?? null }
}

/** All saved lead ids in selection order. Legacy in-memory configs that only carry leadBotId still read. */
export function workflowLeadBotIds(
  config: Pick<BotGroupWorkflowConfig, 'leadBotIds' | 'leadBotId'> | null | undefined
): string[] {
  if (!config) {
    return []
  }
  if (Array.isArray(config.leadBotIds)) {
    return normalizeLeadBotIds(config.leadBotIds)
  }
  return normalizeLeadBotIds([config.leadBotId])
}

/** Lead bots a send actually addresses: lead mode → every selected lead; strict → only leadBotIds[0]. */
export function workflowActiveLeadBotIds(
  config: Pick<BotGroupWorkflowConfig, 'mode' | 'leadBotIds' | 'leadBotId'> | null | undefined
): string[] {
  if (!config) {
    return []
  }
  const ids = workflowLeadBotIds(config)
  if (config.mode === 'lead') {
    return ids
  }
  if (config.mode === 'strict') {
    return ids.slice(0, 1)
  }
  return []
}

function load(): void {
  if (loaded) return
  loaded = true
  try {
    if (typeof localStorage === 'undefined') return
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
    let migrated = false
    for (const [groupId, raw] of Object.entries(parsed)) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const stored = raw as {
        mode?: unknown
        leadBotId?: unknown
        leadBotIds?: unknown
        allowSubagents?: unknown
      }
      if (!isMode(stored.mode)) continue
      // Canonical leadBotIds wins when present; legacy records that only saved leadBotId migrate to a one-item list.
      const leadBotIds = Array.isArray(stored.leadBotIds)
        ? normalizeLeadBotIds(stored.leadBotIds)
        : normalizeLeadBotIds([stored.leadBotId])
      const config = withLeadBotIds(
        {
          mode: stored.mode,
          ...(typeof stored.allowSubagents === 'boolean'
            ? { allowSubagents: stored.allowSubagents }
            : {})
        },
        leadBotIds
      )
      if (
        !Array.isArray(stored.leadBotIds) ||
        stored.leadBotId !== config.leadBotId ||
        JSON.stringify(stored.leadBotIds) !== JSON.stringify(leadBotIds)
      ) {
        migrated = true
      }
      states.set(groupId, {
        groupId,
        config,
        assignments: {}
      })
    }
    if (migrated) persist()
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
  const initial: BotGroupWorkflowState = {
    groupId,
    config: { mode: 'discuss', leadBotIds: [], leadBotId: null },
    assignments: {}
  }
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
  /** Omit to keep the whole saved lead set; explicit null clears it; a string replaces it with one lead. */
  leadBotId?: string | null
): void {
  const current = botGroupWorkflowState(groupId)
  const nextLeadIds =
    leadBotId === undefined ? workflowLeadBotIds(current.config) : leadBotId ? [leadBotId] : []
  states.set(groupId, {
    groupId,
    config: withLeadBotIds(
      { mode, ...(mode === 'strict' ? { allowSubagents: false } : {}) },
      nextLeadIds
    ),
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

/** Replace the whole lead selection, keeping pick order and dropping blanks/repeats. Resets local assignment cards. */
export function setBotGroupLeadAgents(groupId: string, botIds: readonly string[]): void {
  const current = botGroupWorkflowState(groupId)
  states.set(groupId, {
    ...current,
    config: withLeadBotIds(current.config, botIds),
    assignments: {}
  })
  persist()
  emit()
}

/** Add or remove one lead, appending new picks so the first pick stays the primary coordinator. */
export function toggleBotGroupLeadAgent(groupId: string, botId: string): void {
  if (typeof botId !== 'string' || botId.trim().length === 0) return
  const current = botGroupWorkflowState(groupId)
  const ids = workflowLeadBotIds(current.config)
  setBotGroupLeadAgents(
    groupId,
    ids.includes(botId) ? ids.filter((entry) => entry !== botId) : [...ids, botId]
  )
}

/** Plural alias for the multi-select toggle. */
export const toggleBotGroupLeadAgents = toggleBotGroupLeadAgent

/** Compatibility export: selects exactly one lead (or clears with null). Prefer setBotGroupLeadAgents for multi-lead. */
export function setBotGroupLeadAgent(groupId: string, botId: string | null): void {
  setBotGroupLeadAgents(groupId, botId ? [botId] : [])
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
  // The durable task pool only accepts one assignee: the first selected lead owns the task, the rest co-verify.
  const primaryLeadId =
    config.mode === 'lead' ? (workflowActiveLeadBotIds(config)[0] ?? null) : null
  if (config.mode === 'lead' && !primaryLeadId) return null
  const compact = trimmed.replace(/\s+/g, ' ')
  const prefix = config.mode === 'lead' ? '统筹：' : ''
  return {
    title: prefix + compact.slice(0, 200 - prefix.length),
    description: trimmed.slice(0, 10000),
    assigneeBotId: config.mode === 'lead' ? primaryLeadId : null,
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
  leadName?: string,
  botNames?: Readonly<Record<string, string>>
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
      '提交验收前先写详细 Markdown 验收报告（交付物、实现细节、验证命令与实际结果、已知限制与风险），再运行：orca bot task update --task <taskId> --revision <最新revision> --status review --progress 100 --delivery-file <验收报告.md> --artifact <交付文件或目录>...（--artifact 可重复）。也可用 --delivery "多行 Markdown"。完整报告和关联文件会展示在群里与任务卡的「验收详情」中；只写一行“已完成”不视为完整交付。',
      '每次更新 revision 都会增加；下一次更新前先运行 orca bot tasks 读取最新 revision。',
      '〔任务池指令结束〕'
    ].join('\n')
  }
  const activeLeadIds = workflowActiveLeadBotIds(config)
  const primaryLeadId = activeLeadIds[0] ?? null
  const leadLabel = leadName ?? primaryLeadId ?? '主 Agent'
  const isMultiLead = activeLeadIds.length > 1
  const leadNames = activeLeadIds.map((botId) => botNames?.[botId] ?? botId)
  const address = isMultiLead ? leadNames.join('、') : (leadName ?? '主 Agent')
  return [
    '〔本群任务池 · 主 Agent 统筹〕',
    `统筹任务：${task.title}`,
    `taskId：${task.id} · revision：${task.revision} · 负责人：${leadLabel}${isMultiLead ? `（主负责人；多主协同：${leadNames.join('、')}）` : ''}`,
    ...(isMultiLead
      ? [
          '多主协同/交叉核验：各自独立拆解并互相核验关键结论，主汇总需标注分歧。',
          '任务池当前仅支持单 assignee：本统筹任务登记第一位主 Agent 为主负责人，其余主 Agent 通过本群消息共同参与并互相核验关键结论，不要各自重复创建统筹任务。'
        ]
      : []),
    `${address}，请先运行 orca bot tasks 查看此任务，然后自动把工作拆成可执行子任务并写入任务池：`,
    `orca bot task create --parent ${task.id} --title "子任务标题" --description "说明与验收标准" --assignee "成员名或Bot ID"`,
    '只为确实需要执行的工作创建子任务，避免重复和过细拆分；省略 --assignee 时子任务进入待认领，指定成员时自动成为已领取。',
    '子任务负责人用 orca bot tasks 查看、用 orca bot task update 回写 in_progress / blocked / review 和 progress；只有主人最终验收 done。',
    '统筹任务的进度由子任务按权重自动汇总，不能手动填写 --progress；主 Agent 只需跟踪子任务并在必要时更新统筹任务状态。',
    `开始统筹：orca bot task update --task ${task.id} --revision <最新revision> --status in_progress`,
    `所有子任务完成后提交验收：先写详细 Markdown 最终报告（各子任务结论、关键实现、验证命令与结果、风险与残余项），再运行 orca bot task update --task ${task.id} --revision <最新revision> --status review --delivery-file <最终验收报告.md> --artifact <关键文件或目录>...（也可 --delivery "多行 Markdown"）。完整报告与关联文件会展示在群里和任务卡「验收详情」；仍有子任务未完成时后端会拒绝。`,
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

/** Strip @everyone and @mentions of members outside the allowed responders, keeping their names as plain text. */
function sanitizeWorkflowMentions(
  text: string,
  botNames: Readonly<Record<string, string>>,
  allowedBotIds: readonly string[]
): string {
  const allowed = new Set(allowedBotIds)
  let sanitized = text.replace(/@everyone\b/gi, 'everyone')
  for (const [botId, name] of Object.entries(botNames)) {
    if (allowed.has(botId) || !name) {
      continue
    }
    const pattern = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    sanitized = sanitized.replace(new RegExp(`@${pattern}`, 'gi'), name)
  }
  return sanitized
}

export const MULTI_LEAD_CROSS_CHECK_INSTRUCTION =
  '多主协同/交叉核验：各自独立拆解并互相核验关键结论，主汇总需标注分歧'

export function workflowOutgoingText(
  config: BotGroupWorkflowConfig,
  botNames: Readonly<Record<string, string>>,
  text: string
): string {
  if (/^\s*\//.test(text)) return text
  const allowChildren = botGroupWorkflowAllowsSubagents(config)
  const childHint = allowChildren
    ? '可调用自己的原生子 Agent 并行处理子任务，结果由你核验并代表你汇报。'
    : ''
  if (config.mode === 'lead') {
    const leadIds = workflowActiveLeadBotIds(config)
    const namedLeads = leadIds
      .map((botId) => ({ botId, name: botNames[botId] }))
      .filter((lead): lead is { botId: string; name: string } => Boolean(lead.name))
    if (namedLeads.length === 0) {
      return text
    }
    // Mentions of other members must not bypass the selected leads; mentions of every selected lead stay live.
    const sanitized = sanitizeWorkflowMentions(text, botNames, leadIds)
    const mentions = namedLeads.map((lead) => `@${lead.name}`).join(' ')
    if (namedLeads.length > 1) {
      return `${mentions} 〔主 Agent 统筹 · 多主协同〕${MULTI_LEAD_CROSS_CHECK_INSTRUCTION}。${childHint}\n${sanitized}`
    }
    return `${mentions} 〔主 Agent 统筹〕请先拆解任务、明确负责人和交付顺序，协调成员完成后验收并汇总给主人。${childHint}\n${sanitized}`
  }
  if (config.mode === 'claim')
    return `@everyone 〔成员自主认领〕请先说明你准备认领的部分并避免重复工作，完成后汇报交付物和状态。${childHint}\n${text}`
  if (config.mode === 'arena')
    return `@everyone 〔并行评比〕请各自独立完成同一任务，提交方案、成品文件和验证结果，供主人比较后选择。${childHint}\n${text}`
  if (config.mode === 'strict') {
    const executorId = workflowActiveLeadBotIds(config)[0]
    const executorName = executorId ? botNames[executorId] : undefined
    if (!executorId || !executorName) {
      return text
    }
    const sanitized = sanitizeWorkflowMentions(text, botNames, [executorId])
    if (allowChildren)
      return `@${executorName} 〔严格省流·允许子Agent〕只由你对外回答，不把任务转交其他群成员、不@其他成员；可调用你自己的原生子 Agent 处理子任务，结果由你核验并代表你汇报。不要探索性读取、重复验证或过程汇报；仅执行必要的最少工具调用，用最短的准确答案回复：\n${sanitized}`
    return `@${executorName} 〔严格省流〕只由你直接回答，不转交、不@其他成员。不要探索性读取、重复验证或过程汇报；仅执行必要的最少工具调用，用最短的准确答案回复：\n${sanitized}`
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
    // Lead mode seeds every selected lead that is in the room; strict only ever targets the first executor.
    const leadIds = workflowActiveLeadBotIds(config).filter((botId) => memberIds.includes(botId))
    if (leadIds.length === 0) {
      return
    }
    for (const botId of leadIds) {
      assignments[botId] = {
        taskId: `run-${assignedAt}`,
        title: `${config.mode === 'strict' ? '省流执行' : '统筹'}：${title}`,
        status: 'pending',
        assignedAt
      }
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
