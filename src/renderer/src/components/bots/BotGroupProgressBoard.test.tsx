// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { MemberRead } from './use-bot-group-items'
import { BotGroupProgressBoard } from './BotGroupProgressBoard'
import {
  publishBotGroupMemberSession,
  resetBotGroupMemberSessionStoreForTests
} from './bot-group-member-session'

afterEach(() => {
  cleanup()
  resetBotGroupMemberSessionStoreForTests()
})

const alice = { id: 'a', hostId: 'local', name: 'Alice' } as Bot
const bob = { id: 'b', hostId: 'local', name: 'Bob' } as Bot
const read = (bot: Bot, overrides: Record<string, unknown>): MemberRead =>
  ({
    bot,
    working: 0,
    needsYou: 0,
    offline: false,
    state: 'ready',
    chatReady: true,
    list: { items: [], read: { counts: {} } },
    ...overrides
  }) as unknown as MemberRead

describe('BotGroupProgressBoard', () => {
  it('renders live status, task totals, current work and recent completion per Bot', () => {
    const reads = [
      read(alice, {
        working: 1,
        list: {
          items: [
            {
              uid: 'u1',
              number: 7,
              title: 'Build final PDF',
              status: 'working',
              lastActivityAt: 300,
              closedAt: null,
              updatedAt: 300
            },
            {
              uid: 'u2',
              number: 6,
              title: 'Export chapter six',
              status: 'done',
              lastActivityAt: 200,
              closedAt: 200,
              updatedAt: 200
            }
          ],
          read: { counts: { working: 1, done: 1, planned: 1 } }
        }
      }),
      read(bob, { needsYou: 1 })
    ]
    publishBotGroupMemberSession({
      sessionId: 'session-a',
      agent: 'dsh',
      status: 'ready',
      isWorking: false,
      modelLabel: 'DeepSeek V4.1 Flash',
      context: {
        usedTokens: 18600,
        windowTokens: 128000,
        percentage: 15,
        estimated: false,
        reportedModel: 'deepseek-v4',
        autoCompactAtTokens: 102400
      },
      compactions: 1,
      latestCompaction: { tokensBefore: 56800, tokensAfter: 21000, idle: false },
      canReset: true,
      busy: false
    })
    const group = {
      members: [
        { botId: 'a', sessionId: 'session-a' },
        { botId: 'b', sessionId: 'session-b' }
      ]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    const { container } = render(
      <BotGroupProgressBoard members={[bob, alice]} reads={reads} group={group} />
    )
    expect(screen.getByRole('heading', { name: 'Bot 进度' })).toBeTruthy()
    expect(screen.getByText('1 个工作中')).toBeTruthy()
    expect(screen.getByText('1 个需要你')).toBeTruthy()
    expect(screen.getByText('任务合计 · 已完成 1 · 未完成 2')).toBeTruthy()
    expect(
      container
        .querySelector('[data-bot-progress-key="local:a"]')
        ?.getAttribute('data-bot-progress')
    ).toBe('working')
    expect(screen.getByText(/#7 Build final PDF/)).toBeTruthy()
    expect(screen.getByText(/#6 Export chapter six/)).toBeTruthy()
    expect(screen.getByText('暂无任务项')).toBeTruthy()
    expect(screen.getByText('专属会话持续中')).toBeTruthy()
    expect(screen.getByText(/DeepSeek V4\.1 Flash/)).toBeTruthy()
    expect(screen.getByText('上下文 15%')).toBeTruthy()
    expect(screen.getByText('18.6k / 128k tokens')).toBeTruthy()
    expect(screen.getByText('自动压缩阈值 102.4k tokens · 底层上报')).toBeTruthy()
    expect(screen.getByText('上下文已压缩 · 56.8k → 21k tokens')).toBeTruthy()
    expect(screen.getByRole('button', { name: /重置此 Bot 上下文/ })).toBeTruthy()
    expect(screen.getByText('上下文占用：等待底层上报', { exact: false })).toBeTruthy()
    const cards = [...container.querySelectorAll('[data-bot-progress-key]')]
    expect(cards.map((card) => card.getAttribute('data-bot-progress-key'))).toEqual([
      'local:a',
      'local:b'
    ])
  })
})
