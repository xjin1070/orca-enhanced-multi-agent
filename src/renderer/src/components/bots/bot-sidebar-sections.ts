export type BotSidebarSubsection = 'bots' | 'groups'

/** Individual Bots (including their folders) first; Bot group chats in their own section after them. */
export function botSidebarSubsection(entry: {
  kind?: 'bot' | 'group' | 'folder'
}): BotSidebarSubsection {
  return entry.kind === 'group' ? 'groups' : 'bots'
}

/** Stable two-section ordering for display, drag and keyboard navigation; saved order inside each section is kept. */
export function separateBotSidebarSections<T extends { kind?: 'bot' | 'group' | 'folder' }>(
  entries: readonly T[]
): readonly T[] {
  let seenGroup = false
  let needsMove = false
  for (const entry of entries) {
    if (entry.kind === 'group') seenGroup = true
    else if (seenGroup) {
      needsMove = true
      break
    }
  }
  if (!needsMove) return entries
  const bots: T[] = []
  const groups: T[] = []
  for (const entry of entries) (entry.kind === 'group' ? groups : bots).push(entry)
  return [...bots, ...groups]
}
