import type { BotSidebarSubsection } from './bot-sidebar-sections'

// PoC preference: the two Bot sidebar sections remember whether each is folded, per renderer profile.
const STORAGE_KEY = 'bot-sidebar-collapsed-sections-v1'
const SECTIONS: readonly BotSidebarSubsection[] = ['bots', 'groups']

export function readCollapsedBotSidebarSections(): ReadonlySet<BotSidebarSubsection> {
  try {
    if (typeof localStorage === 'undefined') return new Set()
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return new Set()
    return new Set(
      parsed.filter((value): value is BotSidebarSubsection => SECTIONS.includes(value))
    )
  } catch {
    return new Set()
  }
}

export function writeCollapsedBotSidebarSections(
  sections: ReadonlySet<BotSidebarSubsection>
): void {
  try {
    if (typeof localStorage === 'undefined') return
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(SECTIONS.filter((section) => sections.has(section)))
    )
  } catch {
    // Storage can be unavailable in hardened profiles; folding still works in memory for this mount.
  }
}

export function toggledBotSidebarSections(
  current: ReadonlySet<BotSidebarSubsection>,
  section: BotSidebarSubsection
): Set<BotSidebarSubsection> {
  const next = new Set(current)
  if (next.has(section)) next.delete(section)
  else next.add(section)
  return next
}
