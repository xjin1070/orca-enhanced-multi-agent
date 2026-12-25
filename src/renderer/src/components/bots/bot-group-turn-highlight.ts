import { useSyncExternalStore } from 'react'

type HighlightedTurn = { operationId: string; nonce: number; expiresAt: number }

export const BOT_GROUP_TURN_HIGHLIGHT_MS = 2200
let current: HighlightedTurn | null = null
let nonce = 0
let timer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

/** Briefly mark a located Agent turn; scrolling may mount it a frame or two later. */
export function flashBotGroupTurn(operationId: string): void {
  current = { operationId, nonce: ++nonce, expiresAt: Date.now() + BOT_GROUP_TURN_HIGHLIGHT_MS }
  if (timer !== null) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    current = null
    emit()
  }, BOT_GROUP_TURN_HIGHLIGHT_MS)
  emit()
}

export function useBotGroupTurnHighlight(operationId: string): boolean {
  const activeNonce = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => (current?.operationId === operationId ? current.nonce : 0),
    () => 0
  )
  return activeNonce !== 0
}

export function resetBotGroupTurnHighlightForTests(): void {
  if (timer !== null) clearTimeout(timer)
  timer = null
  current = null
  listeners.clear()
}
