// First-open onboarding preference is renderer-local; it never touches Bot group or provider state.
const STORAGE_KEY = 'agent-collaboration-onboarding-seen-v1'
const OPEN_EVENT = 'orca:agent-collaboration:open-onboarding'
let pendingOpen = false

export function shouldAutoOpenBotGroupOnboarding(): boolean {
  try {
    return typeof localStorage === 'undefined' || localStorage.getItem(STORAGE_KEY) !== '1'
  } catch {
    return true
  }
}

export function markBotGroupOnboardingSeen(): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(STORAGE_KEY, '1')
  } catch {
    // Hardened profiles may disallow storage; the tour still works for this session.
  }
}

export function openBotGroupOnboardingTour(): void {
  // Remember the request if no group chat is mounted yet; the next enabled tour consumes it.
  pendingOpen = true
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(OPEN_EVENT))
}

export function consumePendingBotGroupOnboardingTour(): boolean {
  const pending = pendingOpen
  pendingOpen = false
  return pending
}

export function onOpenBotGroupOnboardingTour(listener: () => void): () => void {
  window.addEventListener(OPEN_EVENT, listener)
  return () => window.removeEventListener(OPEN_EVENT, listener)
}

export function resetBotGroupOnboardingForTests(): void {
  pendingOpen = false
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY)
  } catch {}
}
