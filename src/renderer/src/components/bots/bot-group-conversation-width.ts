import { useCallback, useState } from 'react'

const STORAGE_KEY = 'orca.bot-group.conversation-content-width.v1'
export const BOT_GROUP_CONVERSATION_MIN_WIDTH = 480
export const BOT_GROUP_CONVERSATION_DEFAULT_WIDTH = 736
/** Safety ceiling only. The handles clamp to the chat pane's live available width. */
export const BOT_GROUP_CONVERSATION_MAX_WIDTH = 10_000
const KEY_STEP_PX = 16
const KEY_BIG_STEP_PX = 64

export function clampBotGroupConversationWidth(
  width: number,
  maxWidth: number = BOT_GROUP_CONVERSATION_MAX_WIDTH
): number {
  const upper = Math.max(BOT_GROUP_CONVERSATION_MIN_WIDTH, Math.round(maxWidth))
  return Math.min(upper, Math.max(BOT_GROUP_CONVERSATION_MIN_WIDTH, Math.round(width)))
}

function readBotGroupConversationWidth(): number {
  if (typeof window === 'undefined') return BOT_GROUP_CONVERSATION_DEFAULT_WIDTH
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    const value = raw === null ? Number.NaN : Number(raw)
    return Number.isFinite(value)
      ? clampBotGroupConversationWidth(value)
      : BOT_GROUP_CONVERSATION_DEFAULT_WIDTH
  } catch {
    return BOT_GROUP_CONVERSATION_DEFAULT_WIDTH
  }
}

/** The centered conversation column width, independent of the right Agent collaboration sidebar. */
export function useBotGroupConversationWidth(): readonly [number, (width: number) => void] {
  const [width, setWidthState] = useState(readBotGroupConversationWidth)
  const setWidth = useCallback((next: number): void => {
    const clamped = clampBotGroupConversationWidth(next)
    setWidthState(clamped)
    try {
      window.localStorage.setItem(STORAGE_KEY, String(clamped))
    } catch {}
  }, [])
  return [width, setWidth] as const
}

/** Keyboard resize for either edge of the centered column. Moving that edge outward widens the text. */
export function botGroupConversationWidthForKey(
  key: string,
  width: number,
  side: 'left' | 'right',
  shiftKey = false,
  maxWidth: number = BOT_GROUP_CONVERSATION_MAX_WIDTH
): number | null {
  const step = shiftKey ? KEY_BIG_STEP_PX : KEY_STEP_PX
  const upper = Math.max(BOT_GROUP_CONVERSATION_MIN_WIDTH, Math.round(maxWidth))
  const current = Math.min(width, upper)
  const next =
    key === 'Home'
      ? BOT_GROUP_CONVERSATION_MIN_WIDTH
      : key === 'End'
        ? upper
        : key === 'ArrowLeft'
          ? side === 'left'
            ? current + step
            : current - step
          : key === 'ArrowRight'
            ? side === 'left'
              ? current - step
              : current + step
            : null
  return next === null ? null : clampBotGroupConversationWidth(next, upper)
}
