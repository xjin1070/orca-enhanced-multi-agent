/** Lightweight bridge from an Agent card's Needs-you badge to the group's task-pool acceptance inbox. */
const OPEN_REVIEW_INBOX_EVENT = 'orca:open-group-review-inbox'

export type BotGroupReviewInboxRequest = { groupId: string; botId?: string }

export function requestBotGroupReviewInbox(groupId: string, botId?: string): void {
  if (typeof window === 'undefined') return
  window.dispatchEvent(
    new CustomEvent<BotGroupReviewInboxRequest>(OPEN_REVIEW_INBOX_EVENT, {
      detail: { groupId, ...(botId ? { botId } : {}) }
    })
  )
}

export function subscribeBotGroupReviewInbox(
  listener: (request: BotGroupReviewInboxRequest) => void
): () => void {
  if (typeof window === 'undefined') return () => undefined
  const handler = (event: Event) =>
    listener((event as CustomEvent<BotGroupReviewInboxRequest>).detail)
  window.addEventListener(OPEN_REVIEW_INBOX_EVENT, handler)
  return () => window.removeEventListener(OPEN_REVIEW_INBOX_EVENT, handler)
}
