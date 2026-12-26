import { useSyncExternalStore } from 'react'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import type { StructuredAgentContextUsage } from '../../../../shared/agent-session/conversation-context/structured-agent-session-context-usage'
import type { SessionOptionDescriptor } from '../../../../shared/native-chat/input/native-chat-session-options'
import { readBotGroupCompactions } from './bot-group-compaction'
import type { BotGroupChildWorkSummary } from './bot-group-child-work'

export type BotGroupMemberSessionSnapshot = {
  sessionId: string
  agent: string
  status: string
  isWorking: boolean
  /** Provider-confirmed model label; absent until an option report names it. */
  modelLabel?: string
  /** Models the provider exposes for this member's session; absent when it has no model option. */
  modelChoices?: readonly { value: string; label: string }[]
  /** Currently selected/effective model option value, when the provider reports one. */
  selectedModel?: string
  /** Native stop is available for this member's current turn (may include its own child work). */
  canStop?: boolean
  /** A stop request is already in flight. */
  stopPressed?: boolean
  /** Thinking-level choices exposed by the provider for the selected model. */
  effortChoices?: readonly { value: string; label: string }[]
  selectedEffort?: string
  canSetEffort?: boolean
  /** Whether the provider accepts changing the model on this live session. */
  canSetModel?: boolean
  modelDisabledReason?: string
  /** Provider report or usage-derived occupancy. Auto-compaction threshold is report-only. */
  context: {
    usedTokens: number | null
    windowTokens: number | null
    percentage: number
    estimated: boolean
    reportedModel?: string
    autoCompactAtTokens?: number
  } | null
  compactions: number
  latestCompaction: {
    tokensBefore: number | null
    tokensAfter: number | null
    idle: boolean
  } | null
  /** Upstream native-chat child agents and workflow runs for this member, summarized for the collaboration card. */
  childWork?: BotGroupChildWorkSummary
  /** The provider's structured chat reports this member accepts the native `/clear` context reset. */
  canReset: boolean
  busy: boolean
}

/** Only an actual provider/applied model report counts; catalog defaults and guesses are not shown as running state. */
export function reportedMemberModel(
  options: readonly SessionOptionDescriptor[]
): string | undefined {
  const row = options.find((option) => option.id === 'model')
  if (!row || row.kind.type !== 'select') return undefined
  if (!['reported', 'applied'].includes(row.valueSource) && !row.kind.reportedValue)
    return undefined
  const current = row.fallbackModel ?? row.kind.reportedValue ?? row.kind.currentValue
  if (!current || current.toLowerCase() === 'unknown') return undefined
  const choice =
    row.kind.choices?.find((candidate) => candidate.value === current) ??
    row.kind.choices?.find((candidate) => candidate.value === row.kind.currentValue)
  const label = choice?.label ?? current
  return label.toLowerCase() === 'unknown' ? undefined : label
}

export function buildBotGroupMemberSessionSnapshot(input: {
  sessionId: string
  agent: string
  status: string
  isWorking: boolean
  optionSnapshot: readonly SessionOptionDescriptor[]
  contextUsage: StructuredAgentContextUsage | null
  messages: readonly NativeChatMessage[]
  conversationCommands?: readonly string[]
  busy: boolean
  canStop?: boolean
  stopPressed?: boolean
  childWork?: BotGroupChildWorkSummary
}): BotGroupMemberSessionSnapshot {
  const usage = input.contextUsage
  const reportedContextModel =
    usage?.reportedModel && usage.reportedModel.trim().toLowerCase() !== 'unknown'
      ? usage.reportedModel
      : undefined
  const compactions = readBotGroupCompactions(input.messages)
  const latest = compactions.at(-1)
  const modelOption = input.optionSnapshot.find((option) => option.id === 'model')
  const modelSelect = modelOption?.kind.type === 'select' ? modelOption.kind : undefined
  const modelChoices = modelSelect?.choices
    .filter((choice) => choice.value !== '' && choice.value.toLowerCase() !== 'unknown')
    .map((choice) => ({ value: choice.value, label: choice.label }))
  const effortOption = input.optionSnapshot.find((option) => option.id === 'effort')
  const effortSelect = effortOption?.kind.type === 'select' ? effortOption.kind : undefined
  const effortChoices = effortSelect?.choices
    .filter((choice) => choice.value !== '' && choice.value.toLowerCase() !== 'unknown')
    .map((choice) => ({ value: choice.value, label: choice.label }))
  const selectedEffort =
    effortSelect?.currentValue ?? effortSelect?.reportedValue ?? effortOption?.fallbackModel
  const selectedModel =
    modelSelect?.currentValue ??
    modelSelect?.reportedValue ??
    modelOption?.fallbackModel ??
    modelSelect?.choices.find((choice) => choice.value === modelSelect?.currentValue)?.value
  return {
    sessionId: input.sessionId,
    agent: input.agent,
    status: input.status,
    isWorking: input.isWorking,
    modelLabel: reportedMemberModel(input.optionSnapshot),
    ...(modelChoices && modelChoices.length > 0
      ? {
          modelChoices,
          ...(selectedModel ? { selectedModel } : {}),
          canSetModel:
            modelOption?.settable === true &&
            (!input.isWorking || modelOption.transport === 'agent-session'),
          ...(modelOption?.disabledReason
            ? { modelDisabledReason: modelOption.disabledReason }
            : {}),
          ...(effortChoices && effortChoices.length > 0
            ? {
                effortChoices,
                ...(selectedEffort ? { selectedEffort } : {}),
                canSetEffort:
                  effortOption?.settable === true &&
                  (!input.isWorking || effortOption.transport === 'agent-session')
              }
            : {})
        }
      : {}),
    context: usage
      ? {
          usedTokens: usage.usedTokens,
          windowTokens: usage.windowTokens,
          percentage: usage.percentage,
          estimated: usage.estimated,
          ...(reportedContextModel ? { reportedModel: reportedContextModel } : {}),
          ...(usage.autoCompactAtTokens !== undefined
            ? { autoCompactAtTokens: usage.autoCompactAtTokens }
            : {})
        }
      : null,
    compactions: compactions.length,
    latestCompaction: latest
      ? {
          tokensBefore: latest.tokensBefore,
          tokensAfter: latest.tokensAfter,
          idle: latest.idle
        }
      : null,
    ...(input.childWork ? { childWork: input.childWork } : {}),
    canReset: input.conversationCommands?.includes('clear') === true,
    busy: input.busy,
    canStop: input.canStop === true,
    stopPressed: input.stopPressed === true
  }
}

const snapshots = new Map<string, BotGroupMemberSessionSnapshot>()
const listeners = new Set<() => void>()
let sessionsRevision = 0
const actions = new Map<string, () => Promise<{ accepted: boolean; error: string | null }>>()
const modelActions = new Map<
  string,
  (optionId: string, value: string) => Promise<{ accepted: boolean; error: string | null }>
>()
const stopActions = new Map<string, () => Promise<{ accepted: boolean; error: string | null }>>()

function emit(): void {
  sessionsRevision += 1
  for (const listener of listeners) listener()
}

/** Monotonic revision for panels that summarize several member sessions. */
export function getBotGroupMemberSessionsRevision(): number {
  return sessionsRevision
}

function sameSnapshot(
  left: BotGroupMemberSessionSnapshot,
  right: BotGroupMemberSessionSnapshot
): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function publishBotGroupMemberSession(snapshot: BotGroupMemberSessionSnapshot | null): void {
  if (snapshot === null) return
  const current = snapshots.get(snapshot.sessionId)
  if (current && sameSnapshot(current, snapshot)) return
  snapshots.set(snapshot.sessionId, snapshot)
  emit()
}

export function clearBotGroupMemberSession(sessionId: string): void {
  if (!snapshots.delete(sessionId)) return
  emit()
}

export function subscribeBotGroupMemberSessions(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function botGroupMemberSessionSnapshot(
  sessionId: string
): BotGroupMemberSessionSnapshot | undefined {
  return snapshots.get(sessionId)
}

export function useBotGroupMemberSession(
  sessionId: string | undefined
): BotGroupMemberSessionSnapshot | undefined {
  return useSyncExternalStore(
    subscribeBotGroupMemberSessions,
    () => (sessionId ? snapshots.get(sessionId) : undefined),
    () => undefined
  )
}

export function registerBotGroupMemberSessionAction(
  sessionId: string,
  action: (() => Promise<{ accepted: boolean; error: string | null }>) | null
): void {
  if (action) actions.set(sessionId, action)
  else actions.delete(sessionId)
}

/** Explicit user action only. Runs the provider's own `/clear`; never called automatically on errors or idle. */
export async function resetBotGroupMemberContext(
  sessionId: string
): Promise<{ accepted: boolean; error: string | null }> {
  const action = actions.get(sessionId)
  if (!action) return { accepted: false, error: '专属会话尚未连接，无法重置上下文。' }
  try {
    return await action()
  } catch (error) {
    return { accepted: false, error: error instanceof Error ? error.message : '重置上下文失败。' }
  }
}

export function registerBotGroupMemberModelAction(
  sessionId: string,
  action:
    | ((optionId: string, value: string) => Promise<{ accepted: boolean; error: string | null }>)
    | null
): void {
  if (action) modelActions.set(sessionId, action)
  else modelActions.delete(sessionId)
}

/** Explicit user pick through the provider's own structured model option. */
export async function setBotGroupMemberModel(
  sessionId: string,
  model: string
): Promise<{ accepted: boolean; error: string | null }> {
  const action = modelActions.get(sessionId)
  if (!action) return { accepted: false, error: '专属会话尚未连接，无法切换模型。' }
  try {
    return await action('model', model)
  } catch (error) {
    return { accepted: false, error: error instanceof Error ? error.message : '切换模型失败。' }
  }
}

/** Explicit user pick of a thinking-level option; provider reports determine whether it applies. */
export async function setBotGroupMemberEffort(
  sessionId: string,
  effort: string
): Promise<{ accepted: boolean; error: string | null }> {
  const action = modelActions.get(sessionId)
  if (!action) return { accepted: false, error: '专属会话尚未连接，无法调整思考强度。' }
  try {
    return await action('effort', effort)
  } catch (error) {
    return { accepted: false, error: error instanceof Error ? error.message : '调整思考强度失败。' }
  }
}

export function registerBotGroupMemberStopAction(
  sessionId: string,
  action: (() => Promise<{ accepted: boolean; error: string | null }>) | null
): void {
  if (action) stopActions.set(sessionId, action)
  else stopActions.delete(sessionId)
}

/** Explicit user action only: stop this member's current turn, leaving its context and other members untouched. */
export async function stopBotGroupMemberSession(
  sessionId: string
): Promise<{ accepted: boolean; error: string | null }> {
  const action = stopActions.get(sessionId)
  if (!action) return { accepted: false, error: '专属会话尚未连接或当前没有可停止的工作。' }
  try {
    return await action()
  } catch (error) {
    return { accepted: false, error: error instanceof Error ? error.message : '停止失败，请重试。' }
  }
}

export function resetBotGroupMemberSessionStoreForTests(): void {
  snapshots.clear()
  sessionsRevision = 0
  actions.clear()
  modelActions.clear()
  stopActions.clear()
  listeners.clear()
}
