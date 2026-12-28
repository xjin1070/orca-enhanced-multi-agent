import { describe, expect, it } from 'vitest'
import type { BotGroupMessage } from '../../../../shared/bots/groups/bot-group'
import { botGroupOutputCount, filterBotGroupOutputs } from './bot-group-output-filter'

type Row = BotGroupMessage & { detached?: true }
const turn = (botId: string, operationId: string) => ({ operationId, botId, botName: botId })

function row(overrides: Record<string, unknown>): Row {
  return {
    id: 'm',
    groupId: 'g',
    sequence: 1,
    createdAt: 1,
    author: { kind: 'owner' },
    text: '',
    turns: [],
    ...overrides
  } as unknown as Row
}

const messages: Row[] = [
  row({ id: 'prompt', text: '请汇总进度', turns: [turn('alice', 'op-a1'), turn('bob', 'op-b1')] }),
  row({
    id: 'alice-post',
    sequence: 2,
    author: { kind: 'bot', id: 'alice', name: 'Alice' },
    text: 'Alice 的进度汇报',
    turns: [turn('alice', 'op-a2'), turn('bob', 'op-b2')]
  }),
  row({
    id: 'alice-note',
    sequence: 3,
    author: { kind: 'bot', id: 'alice', name: 'Alice' },
    text: 'Alice 的普通群消息',
    turns: []
  }),
  row({
    id: 'bob-reply',
    sequence: 4,
    author: { kind: 'bot', id: 'bob', name: 'Bob' },
    text: 'Bob 的输出',
    turns: [turn('bob', 'op-b3')],
    remoteAsks: [{ requestId: 'ask' }]
  })
]

describe('filterBotGroupOutputs', () => {
  it('returns the original timeline for All and only the selected Bot turns/lines for one Bot', () => {
    expect(filterBotGroupOutputs(messages, null)).toBe(messages)
    const alice = filterBotGroupOutputs(messages, 'alice')
    expect(alice.map((message) => message.id)).toEqual(['prompt', 'alice-post', 'alice-note'])
    expect(alice[0]).toMatchObject({ detached: true })
    expect(alice[0]?.turns.map((item) => item.operationId)).toEqual(['op-a1'])
    expect(alice[1]?.turns.map((item) => item.operationId)).toEqual(['op-a2'])
    expect(alice[1]?.detached).toBeUndefined()
    expect(alice[2]?.text).toBe('Alice 的普通群消息')
    expect(alice.some((message) => message.id === 'bob-reply')).toBe(false)
  })

  it('hides remote asks from another author when only a Bot turn is retained', () => {
    const only = filterBotGroupOutputs(
      [
        row({
          id: 'other',
          author: { kind: 'bot', id: 'bob', name: 'Bob' },
          turns: [turn('alice', 'op-a')],
          remoteAsks: [{ requestId: 'ask' }]
        })
      ],
      'alice'
    )
    expect(only).toHaveLength(1)
    expect(only[0]).toMatchObject({ detached: true, remoteAsks: [] })
  })

  it('counts every output the selected Bot view can show, including text-only posts', () => {
    expect(botGroupOutputCount(messages, 'alice')).toBe(3)
    expect(botGroupOutputCount(messages, 'bob')).toBe(3)
    expect(botGroupOutputCount(messages, 'nobody')).toBe(0)
  })
})
