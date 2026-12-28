// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { BotGroupMessage } from '../../../../shared/bots/groups/bot-group'
import type { BotGroupSession } from './groups/BotGroupSessionReader'
import { BotGroupQueuedSummary, groupQueueCountsByAgent } from './BotGroupQueuedSummary'

afterEach(cleanup)

function ownerWithQueuedTurns(
  id: string,
  turns: { operationId: string; botId: string; botName: string; sessionId: string }[]
): BotGroupMessage {
  return {
    id,
    groupId: 'g',
    sequence: 1,
    author: { kind: 'owner' },
    text: 'queued',
    createdAt: 1,
    turns: turns.map((turn) => ({ ...turn, agent: 'dsh', avatar: null })),
    remoteAsks: []
  } as never
}

function sessionHolding(ids: Set<string>): BotGroupSession {
  return {
    queuedMessages: {
      holds: (operationId: string) => ids.has(operationId),
      pending: () => null
    }
  } as unknown as BotGroupSession
}

it('summarizes queued messages in total and per responsible Agent while ignoring turns that already started', () => {
  const messages = [
    ownerWithQueuedTurns('m1', [
      { operationId: 'ds-1', botId: 'ds', botName: 'DS', sessionId: 'seat-ds' },
      { operationId: 'codex-1', botId: 'codex', botName: 'Codex', sessionId: 'seat-codex' }
    ]),
    ownerWithQueuedTurns('m2', [
      { operationId: 'ds-2', botId: 'ds', botName: 'DS', sessionId: 'seat-ds' }
    ]),
    ownerWithQueuedTurns('m3', [
      { operationId: 'codex-running', botId: 'codex', botName: 'Codex', sessionId: 'seat-codex' }
    ])
  ]
  const sessions = new Map<string, BotGroupSession>([
    ['seat-ds', sessionHolding(new Set(['ds-1', 'ds-2']))],
    ['seat-codex', sessionHolding(new Set(['codex-1']))]
  ])
  expect(groupQueueCountsByAgent(messages, sessions)).toEqual({
    total: 3,
    agents: [
      { botId: 'ds', name: 'DS', count: 2 },
      { botId: 'codex', name: 'Codex', count: 1 }
    ]
  })
  const view = render(<BotGroupQueuedSummary messages={messages} sessions={sessions} />)
  expect(view.container.textContent).toContain('有 3 条排队消息')
  expect(view.container.querySelector('[data-bot-group-queued-agent="ds"]')?.textContent).toContain(
    'DS 2 条'
  )
  expect(
    view.container.querySelector('[data-bot-group-queued-agent="codex"]')?.textContent
  ).toContain('Codex 1 条')

  const afterCancel = new Map<string, BotGroupSession>([
    ['seat-ds', sessionHolding(new Set(['ds-2']))],
    ['seat-codex', sessionHolding(new Set())]
  ])
  view.rerender(<BotGroupQueuedSummary messages={messages} sessions={afterCancel} />)
  expect(view.container.textContent).toContain('有 1 条排队消息')
  expect(view.container.textContent).toContain('DS 1 条')
  expect(view.container.textContent).not.toContain('Codex 1 条')
  view.rerender(<BotGroupQueuedSummary messages={messages} sessions={new Map()} />)
  expect(view.container.firstChild).toBeNull()
  expect(screen.queryByRole('status')).toBeNull()
})
