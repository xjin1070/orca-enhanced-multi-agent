import { useSyncExternalStore } from 'react'

export const BOT_GROUP_TRACE_MODES = ['off', 'summary', 'detailed'] as const
export type BotGroupTraceMode = (typeof BOT_GROUP_TRACE_MODES)[number]

const STORAGE_KEY = 'bgtrace_v1'
const SERVER_MODE: BotGroupTraceMode = 'off'
let memoryMode: BotGroupTraceMode = 'off'
let cached: BotGroupTraceMode | null = null
const listeners = new Set<() => void>()

function isTraceMode(value: unknown): value is BotGroupTraceMode {
  return typeof value === 'string' && (BOT_GROUP_TRACE_MODES as readonly string[]).includes(value)
}

function readStored(): BotGroupTraceMode {
  if (typeof window === 'undefined') return memoryMode
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    return isTraceMode(stored) ? stored : memoryMode
  } catch {
    return memoryMode
  }
}

function current(): BotGroupTraceMode {
  if (cached === null) cached = readStored()
  return cached
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setBotGroupTraceMode(mode: BotGroupTraceMode): void {
  memoryMode = mode
  cached = mode
  try {
    if (typeof window !== 'undefined') window.localStorage.setItem(STORAGE_KEY, mode)
  } catch {
    // Storage can be unavailable in tests; the in-memory preference still applies.
  }
  for (const listener of [...listeners]) listener()
}

/** PoC profile preference: off keeps Orca's shipped view, summary adds compact trace cards, detailed expands the native transcript. */
export function useBotGroupTraceMode(): BotGroupTraceMode {
  return useSyncExternalStore(subscribe, current, () => SERVER_MODE)
}
