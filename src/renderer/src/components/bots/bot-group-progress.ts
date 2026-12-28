import type { BotItemStatus } from '../../../../shared/bots/items/bot-items'
import type {
  BotGroupTask,
  BotGroupTaskStatus
} from '../../../../shared/bots/bot-group-collaboration'

export type BotProgressStatus = 'working' | 'needs-you' | 'waiting' | 'idle' | 'offline' | 'loading'

export type BotGroupProgressSource = {
  key: string
  name: string
  /** Live sessions the Bot's own activity model counts as working right now. */
  working: number
  /** Provider session is actively executing a turn even if it has no tracked Items. */
  liveWorking?: boolean
  /** Live asks waiting on the owner. */
  needsYou: number
  offline: boolean
  state?: string
  chatReady?: boolean
  items: readonly {
    uid: string
    number: number
    title: string
    status: BotItemStatus
    lastActivityAt: number
    closedAt: number | null
    updatedAt: number
  }[]
  counts?: Partial<Record<BotItemStatus, number>>
}

export type BotProgressTask = { uid: string; number: number; title: string; status: BotItemStatus }

export type BotProgressCard = {
  key: string
  name: string
  status: BotProgressStatus
  workingSessions: number
  needsYou: number
  /** Durable group tasks currently waiting on the owner's acceptance. */
  needsYouTasks: number
  inProgress: number
  completed: number
  unfinished: number
  planned: number
  waiting: number
  canceled: number
  currentTask: BotProgressTask | null
  completedTask: (BotProgressTask & { completedAt: number | null }) | null
}

/** Durable group task status projected into the Bot Items vocabulary used by this compact board. */
export function botGroupTaskItemStatus(status: BotGroupTaskStatus): BotItemStatus {
  if (status === 'pending') return 'planned'
  if (status === 'in_progress') return 'working'
  if (status === 'claimed') return 'planned'
  if (status === 'blocked') return 'waiting'
  if (status === 'review') return 'needs_you'
  if (status === 'done') return 'done'
  return 'canceled'
}

/** Assigned durable tasks become the authoritative tracked work for that Bot on the collaboration board. */
export function botGroupTaskItems(
  tasks: readonly BotGroupTask[]
): BotGroupProgressSource['items'][number][] {
  return tasks.map((task, index) => ({
    uid: task.id,
    number: index + 1,
    title: task.title,
    status: botGroupTaskItemStatus(task.status),
    lastActivityAt: task.updatedAt,
    closedAt: task.completedAt ?? null,
    updatedAt: task.updatedAt
  }))
}

const STATUS_ORDER: Record<BotProgressStatus, number> = {
  working: 0,
  'needs-you': 1,
  waiting: 2,
  loading: 3,
  idle: 4,
  offline: 5
}

const OPEN_STATUSES: readonly BotItemStatus[] = ['planned', 'working', 'waiting', 'needs_you']

function tally(items: BotGroupProgressSource['items']): Partial<Record<BotItemStatus, number>> {
  const counts: Partial<Record<BotItemStatus, number>> = {}
  for (const item of items) counts[item.status] = (counts[item.status] ?? 0) + 1
  return counts
}

function activityTime(item: {
  lastActivityAt: number
  closedAt: number | null
  updatedAt: number
}): number {
  return item.lastActivityAt || item.updatedAt
}

function completionTime(item: {
  lastActivityAt: number
  closedAt: number | null
  updatedAt: number
}): number {
  return item.closedAt || item.lastActivityAt || item.updatedAt
}

const TASK_PRIORITY: readonly BotItemStatus[] = ['working', 'needs_you', 'waiting', 'planned']

/**
 * Project the right sidebar's existing live member reads into a compact board.
 * Status comes from live sessions; task totals come from the Bot's own Items store.
 * This is deliberately pure so the PoC can be verified without RPC or timers.
 */
export function summarizeBotGroupProgress(
  sources: readonly BotGroupProgressSource[]
): BotProgressCard[] {
  const cards = sources.map((source): BotProgressCard => {
    const counts =
      source.counts && Object.keys(source.counts).length > 0 ? source.counts : tally(source.items)
    const liveWorking = source.liveWorking === true
    const trackedInProgress = counts.working ?? 0
    const inProgress = Math.max(trackedInProgress, liveWorking ? 1 : 0)
    const completed = counts.done ?? 0
    const planned = counts.planned ?? 0
    const waiting = counts.waiting ?? 0
    const needsYouTasks = counts.needs_you ?? 0
    const canceled = counts.canceled ?? 0
    const trackedUnfinished = OPEN_STATUSES.reduce((sum, status) => sum + (counts[status] ?? 0), 0)
    const unfinished = Math.max(trackedUnfinished, liveWorking ? 1 : 0)
    const status: BotProgressStatus = source.offline
      ? 'offline'
      : source.state === 'loading' &&
          source.items.length === 0 &&
          !liveWorking &&
          source.working === 0
        ? 'loading'
        : source.working > 0 || liveWorking
          ? 'working'
          : source.needsYou > 0 || needsYouTasks > 0
            ? 'needs-you'
            : waiting > 0
              ? 'waiting'
              : 'idle'
    let currentTask: BotProgressTask | null = null
    for (const wanted of TASK_PRIORITY) {
      const candidates = source.items
        .filter((item) => item.status === wanted)
        .toSorted((a, b) => activityTime(b) - activityTime(a))
      if (candidates.length === 0) continue
      const picked = candidates[0]!
      currentTask = {
        uid: picked.uid,
        number: picked.number,
        title: picked.title,
        status: picked.status
      }
      break
    }
    const done = source.items
      .filter((item) => item.status === 'done')
      .toSorted((a, b) => completionTime(b) - completionTime(a))
    const latestDone = done[0]
    const completedTask = latestDone
      ? {
          uid: latestDone.uid,
          number: latestDone.number,
          title: latestDone.title,
          status: latestDone.status,
          completedAt: latestDone.closedAt ?? latestDone.updatedAt
        }
      : null
    return {
      key: source.key,
      name: source.name,
      status,
      workingSessions: Math.max(source.working, liveWorking ? 1 : 0),
      needsYou: Math.max(source.needsYou, needsYouTasks),
      needsYouTasks,
      inProgress,
      completed,
      unfinished,
      planned,
      waiting,
      canceled,
      currentTask,
      completedTask
    }
  })
  return cards.sort(
    (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name)
  )
}

export function botGroupProgressTotals(cards: readonly BotProgressCard[]): {
  working: number
  needsYou: number
  completed: number
  unfinished: number
} {
  return cards.reduce(
    (totals, card) => ({
      working: totals.working + (card.status === 'working' ? 1 : 0),
      needsYou: totals.needsYou + (card.status === 'needs-you' ? 1 : 0),
      completed: totals.completed + card.completed,
      unfinished: totals.unfinished + card.unfinished
    }),
    { working: 0, needsYou: 0, completed: 0, unfinished: 0 }
  )
}
