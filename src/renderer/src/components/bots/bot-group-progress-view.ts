export const BOT_PROGRESS_VIEW_MODES = ['collapsed', 'compact', 'detailed'] as const
export type BotProgressViewMode = (typeof BOT_PROGRESS_VIEW_MODES)[number]
export const DEFAULT_BOT_PROGRESS_VIEW_MODE: BotProgressViewMode = 'detailed'
/** Fallback preference set by the panel-wide control; a member's own choice overrides it. */
export const ALL_AGENT_PROGRESS_VIEW_KEY = '*'

// Per-renderer-profile preference: every member card remembers its own display mode.
const STORAGE_KEY = 'agftk.qkznjcooxw.tkzqrvk-aqx-v2'

export function isBotProgressViewMode(value: unknown): value is BotProgressViewMode {
  return typeof value === 'string' && (BOT_PROGRESS_VIEW_MODES as readonly string[]).includes(value)
}

export function readBotProgressViewModes(): Readonly<Record<string, BotProgressViewMode>> {
  try {
    if (typeof localStorage === 'undefined') return {}
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const modes: Record<string, BotProgressViewMode> = {}
    for (const [key, value] of Object.entries(parsed))
      if (isBotProgressViewMode(value)) modes[key] = value
    return modes
  } catch {
    return {}
  }
}

export function writeBotProgressViewModes(
  modes: Readonly<Record<string, BotProgressViewMode>>
): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(STORAGE_KEY, JSON.stringify(modes))
  } catch {
    // Storage may be unavailable in hardened profiles; the choice still applies in memory for this mount.
  }
}

/** The mode a card actually renders: a temporary adaptive override wins over the saved base preference. */
export function adaptiveProgressViewMode(
  base: BotProgressViewMode,
  override: BotProgressViewMode | undefined
): BotProgressViewMode {
  return override ?? base
}

/**
 * Clicking the card body toggles between detailed and its saved base preference:
 * detailed → collapsed, collapsed → detailed, compact → detailed → compact again.
 */
export function toggledAdaptiveProgressView(
  base: BotProgressViewMode,
  override: BotProgressViewMode | undefined
): BotProgressViewMode | undefined {
  if (override !== undefined) return undefined
  return base === 'detailed' ? 'collapsed' : 'detailed'
}

export function progressViewModeFor(
  modes: Readonly<Record<string, BotProgressViewMode>>,
  cardKey: string
): BotProgressViewMode {
  return modes[cardKey] ?? modes[ALL_AGENT_PROGRESS_VIEW_KEY] ?? DEFAULT_BOT_PROGRESS_VIEW_MODE
}

/** The checked panel-wide mode only when every visible Agent currently uses it; null means mixed. */
export function unifiedBotProgressViewMode(
  modes: Readonly<Record<string, BotProgressViewMode>>,
  cardKeys: readonly string[]
): BotProgressViewMode | null {
  if (cardKeys.length === 0) return null
  const first = progressViewModeFor(modes, cardKeys[0]!)
  return cardKeys.every((key) => progressViewModeFor(modes, key) === first) ? first : null
}

/** Apply one mode to every Agent now and to members that join later, clearing individual overrides. */
export function allAgentsProgressViewMode(
  mode: BotProgressViewMode
): Record<string, BotProgressViewMode> {
  return { [ALL_AGENT_PROGRESS_VIEW_KEY]: mode }
}
