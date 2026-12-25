import { useSyncExternalStore } from 'react'

export type BotGroupLeadCompletion = {
  groupId: string
  operationId: string
  botName: string
  completedAt: number
}

const completions = new Map<string, BotGroupLeadCompletion>()
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function publishBotGroupLeadCompletion(
  groupId: string,
  input: { operationId: string; botName: string }
): void {
  if (completions.get(groupId)?.operationId === input.operationId) return
  completions.set(groupId, { groupId, ...input, completedAt: Date.now() })
  emit()
}

export function clearBotGroupLeadCompletion(groupId: string): void {
  if (completions.delete(groupId)) emit()
}

export function acknowledgeBotGroupLeadCompletion(groupId: string): void {
  clearBotGroupLeadCompletion(groupId)
}

export function useBotGroupLeadCompletion(
  groupId: string | null | undefined
): BotGroupLeadCompletion | undefined {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => (groupId ? completions.get(groupId) : undefined),
    () => undefined
  )
}

export function resetBotGroupLeadCompletionsForTests(): void {
  completions.clear()
  listeners.clear()
}
