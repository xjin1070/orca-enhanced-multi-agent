const STORAGE_KEY = 'orca.bot-group.lead-summary.viewed.v1'
const MAX_REMEMBERED = 200

function readViewed(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === 'string')
      : []
  } catch {
    return []
  }
}

/** Locally remembers which lead summaries the owner has already seen, across conversation switches and restarts. */
export function hasViewedBotGroupLeadSummary(operationId: string): boolean {
  return readViewed().includes(operationId)
}

export function markBotGroupLeadSummaryViewed(operationId: string): void {
  if (typeof window === 'undefined' || !operationId) return
  try {
    const viewed = readViewed().filter((value) => value !== operationId)
    viewed.push(operationId)
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(viewed.slice(-MAX_REMEMBERED)))
  } catch {}
}
