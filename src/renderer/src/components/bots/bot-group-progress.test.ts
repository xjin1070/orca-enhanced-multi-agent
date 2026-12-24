import { describe, expect, it } from 'vitest'
import {
  botGroupProgressTotals,
  summarizeBotGroupProgress,
  type BotGroupProgressSource
} from './bot-group-progress'

function task(
  uid: string,
  number: number,
  title: string,
  status: BotGroupProgressSource['items'][number]['status'],
  time: number,
  closedAt: number | null = null
) {
  return { uid, number, title, status, lastActivityAt: time, closedAt, updatedAt: time }
}

function source(
  name: string,
  overrides: Partial<BotGroupProgressSource> = {}
): BotGroupProgressSource {
  return {
    key: `local:${name}`,
    name,
    working: 0,
    needsYou: 0,
    offline: false,
    state: 'ready',
    items: [],
    ...overrides
  }
}

describe('summarizeBotGroupProgress', () => {
  it('separates live working, blocked, waiting, idle and offline Bots in priority order', () => {
    const cards = summarizeBotGroupProgress([
      source('Dave'),
      source('Erin', { offline: true, working: 2 }),
      source('Carol', { counts: { waiting: 1 } }),
      source('Bob', { needsYou: 2 }),
      source('Alice', { working: 1, counts: { working: 1 } }),
      source('Frank', { state: 'loading' })
    ])
    expect(cards.map((card) => [card.name, card.status])).toEqual([
      ['Alice', 'working'],
      ['Bob', 'needs-you'],
      ['Carol', 'waiting'],
      ['Frank', 'loading'],
      ['Dave', 'idle'],
      ['Erin', 'offline']
    ])
    expect(botGroupProgressTotals(cards)).toEqual({
      working: 1,
      needsYou: 1,
      completed: 0,
      unfinished: 2
    })
  })

  it('reports task totals and picks the most recently active current task plus the latest completed task', () => {
    const [card] = summarizeBotGroupProgress([
      source('Alice', {
        working: 1,
        counts: { working: 1, done: 2, planned: 2, waiting: 1, needs_you: 1, canceled: 1 },
        items: [
          task('old-working', 2, 'Old working item', 'working', 100),
          task('new-working', 7, 'Build the final PDF', 'working', 300),
          task('needs', 8, 'Confirm chapter numbering', 'needs_you', 350),
          task('done-old', 3, 'Draft chapter three', 'done', 120, 120),
          task('done-new', 6, 'Export chapter six', 'done', 150, 500)
        ]
      })
    ])
    expect(card).toMatchObject({
      status: 'working',
      inProgress: 1,
      completed: 2,
      unfinished: 5,
      planned: 2,
      waiting: 1,
      canceled: 1,
      needsYou: 1
    })
    expect(card?.currentTask).toEqual({
      uid: 'new-working',
      number: 7,
      title: 'Build the final PDF',
      status: 'working'
    })
    expect(card?.completedTask).toMatchObject({ uid: 'done-new', completedAt: 500 })
  })

  it('falls back to loaded items when server counts are absent and handles a Bot with no items', () => {
    const cards = summarizeBotGroupProgress([
      source('Bob', {
        needsYou: 1,
        items: [
          task('planned', 1, 'Write the next section', 'planned', 10),
          task('done', 2, 'Collect references', 'done', 20, 20)
        ]
      }),
      source('Idle')
    ])
    expect(cards[0]).toMatchObject({
      status: 'needs-you',
      unfinished: 1,
      planned: 1,
      completed: 1,
      needsYou: 1
    })
    expect(cards[1]).toMatchObject({
      status: 'idle',
      currentTask: null,
      completedTask: null,
      unfinished: 0,
      completed: 0
    })
  })
})
