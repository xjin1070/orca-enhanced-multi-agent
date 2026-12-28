// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { MemberRead } from './groups/use-bot-group-items'
import { BotGroupProgressBoard } from './BotGroupProgressBoard'
import {
  botGroupMemberSessionSnapshot,
  clearBotGroupMemberSession,
  getBotGroupMemberSessionsRevision,
  publishBotGroupMemberSession,
  resetBotGroupMemberSessionStoreForTests
} from './bot-group-member-session'
import {
  isBotProgressViewMode,
  progressViewModeFor,
  readBotProgressViewModes,
  writeBotProgressViewModes
} from './bot-group-progress-view'
import {
  resetBotGroupWorkflowStoreForTests,
  setBotGroupWorkflowMode,
  toggleBotGroupLeadAgent
} from './bot-group-workflow'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  resetBotGroupMemberSessionStoreForTests()
  resetBotGroupWorkflowStoreForTests()
  collaborationMock.tasks = []
})

const mocks = vi.hoisted(() => ({
  openBotSettings: vi.fn(),
  updateBot: vi.fn(async () => undefined)
}))
vi.mock('@/lib/bots/settings/bot-settings-open', () => ({ openBotSettings: mocks.openBotSettings }))
vi.mock('@/lib/bot-catalog', () => ({ updateBot: mocks.updateBot }))
const collaborationMock = vi.hoisted(() => ({ tasks: [] as unknown[] }))
vi.mock('./bot-group-collaboration-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./bot-group-collaboration-store')>()
  const snapshot = {
    groupId: 'g',
    announcement: null,
    reads: [],
    tasks: [],
    templates: [],
    cards: [],
    cardDeliveries: [],
    totalProgress: 0,
    updatedAt: 0
  }
  return {
    ...actual,
    useBotGroupCollaboration: () => ({ snapshot, error: undefined }),
    useBotGroupCollaborationSnapshot: () => ({ tasks: collaborationMock.tasks })
  }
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
      id: 'g',
      members: [
        { botId: 'a', sessionId: 'session-a' },
        { botId: 'b', sessionId: 'session-b' }
      ]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    const { container } = render(
      <BotGroupProgressBoard members={[bob, alice]} reads={reads} group={group} />
    )
    expect(screen.getByRole('heading', { name: 'Agent 协作' })).toBeTruthy()
    expect(screen.getByText('1 个工作中')).toBeTruthy()
    expect(screen.getByText('1 个需要你')).toBeTruthy()
    expect(screen.getByText('任务合计 · 已完成 1 · 未完成 2')).toBeTruthy()
    expect(
      container
        .querySelector('[data-bot-progress-key="local:a"]')
        ?.getAttribute('data-bot-progress')
    ).toBe('working')
    const aliceCard = container.querySelector('[data-bot-progress-key="local:a"]')!
    const bobCard = container.querySelector('[data-bot-progress-key="local:b"]')!
    const aliceDot = aliceCard.querySelector('[data-bot-progress-dot]')!
    const bobDot = bobCard.querySelector('[data-bot-progress-dot]')!
    expect(aliceDot.className).toContain('bg-emerald-500')
    expect(aliceDot.getAttribute('data-bot-progress-dot-status')).toBe('working')
    expect(aliceCard.querySelector('[data-bot-running-icon]')?.getAttribute('aria-label')).toBe(
      '运行中'
    )
    expect(aliceCard.querySelector('[data-bot-running-icon] .animate-spin')).toBeTruthy()
    expect(bobDot.className).toContain('bg-rose-500')
    expect(bobCard.querySelector('[data-bot-running-icon]')).toBeNull()
    expect(screen.getByText(/#7 Build final PDF/)).toBeTruthy()
    expect(screen.getByText(/#6 Export chapter six/)).toBeTruthy()
    expect(screen.getByText('暂无任务项')).toBeTruthy()
    expect(screen.getByText('专属会话持续中')).toBeTruthy()
    expect(screen.getByText(/DeepSeek V4\.1 Flash/)).toBeTruthy()
    expect(screen.getByText('上下文 15%')).toBeTruthy()
    expect(screen.getByText('18.6k / 128k tokens')).toBeTruthy()
    expect(
      container.querySelector('[data-bot-session-context] [data-bot-context-ring="15"]')
    ).toBeTruthy()
    expect(
      container.querySelector('[data-bot-session-context] [data-bot-context-tokens-icon]')
    ).toBeTruthy()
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

  it('offers collapsed, compact and detailed views per Agent, persists each independently and keeps others unchanged', () => {
    const reads = [read(alice, {}), read(bob, {})]
    publishBotGroupMemberSession({
      sessionId: 'session-a',
      agent: 'dsh',
      status: 'ready',
      isWorking: false,
      modelLabel: 'DeepSeek V4.1 Flash',
      context: { usedTokens: 262500, windowTokens: 1048576, percentage: 25, estimated: true },
      compactions: 6,
      latestCompaction: { tokensBefore: 56700, tokensAfter: 26200, idle: false },
      canReset: true,
      busy: false
    })
    const group = {
      id: 'g',
      members: [
        { botId: 'a', sessionId: 'session-a' },
        { botId: 'b', sessionId: 'session-b' }
      ]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    const view = render(
      <BotGroupProgressBoard members={[alice, bob]} reads={reads} group={group} />
    )
    const card = () =>
      view.container.querySelector('[data-bot-progress-key="local:a"]') as HTMLElement
    expect(card().getAttribute('data-bot-progress-view')).toBe('detailed')
    expect(card().querySelector('[data-bot-session-details]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Alice：折叠' }))
    expect(card().getAttribute('data-bot-progress-view')).toBe('collapsed')
    expect(card().querySelector('[data-bot-session-details]')).toBeNull()
    expect(card().querySelector('[data-bot-progress-compact]')).toBeNull()
    expect(card().textContent).not.toContain('进行中 0')
    expect(
      view.container
        .querySelector('[data-bot-progress-key="local:b"]')
        ?.getAttribute('data-bot-progress-view')
    ).toBe('detailed')
    fireEvent.click(screen.getByRole('button', { name: 'Alice：精简' }))
    expect(card().getAttribute('data-bot-progress-view')).toBe('compact')
    const compact = card().querySelector('[data-bot-progress-compact]')
    expect(compact?.textContent).toContain('已完成 0')
    expect(compact?.textContent).toContain('上下文约 25%')
    expect(
      card().querySelector('[data-bot-progress-compact] [data-bot-context-ring="25"]')
    ).toBeTruthy()
    expect(compact?.textContent).toContain('已压缩 6 次')
    expect(card().querySelector('[data-bot-session-details]')).toBeNull()
    expect(card().querySelector('[data-bot-session-reset]')).toBeNull()
    expect(
      view.container
        .querySelector('[data-bot-progress-key="local:b"]')
        ?.getAttribute('data-bot-progress-view')
    ).toBe('detailed')
    view.unmount()
    const reopened = render(
      <BotGroupProgressBoard members={[alice, bob]} reads={reads} group={group} />
    )
    expect(
      reopened.container
        .querySelector('[data-bot-progress-key="local:a"]')
        ?.getAttribute('data-bot-progress-view')
    ).toBe('compact')
    fireEvent.click(screen.getByRole('button', { name: 'Alice：详细' }))
    expect(
      reopened.container
        .querySelector('[data-bot-progress-key="local:a"]')
        ?.getAttribute('data-bot-progress-view')
    ).toBe('detailed')
    expect(reopened.container.querySelector('[data-bot-session-details]')).toBeTruthy()
    expect(readBotProgressViewModes()).toEqual({ 'local:a': 'detailed' })
  })

  it('applies one panel-wide mode to all Agents, shows Mixed after a per-Agent override, and keeps it for later members', () => {
    const reads = [read(alice, {}), read(bob, {})]
    const group = {
      id: 'g',
      members: [
        { botId: 'a', sessionId: 'session-a' },
        { botId: 'b', sessionId: 'session-b' }
      ]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    const view = render(
      <BotGroupProgressBoard members={[alice, bob]} reads={reads} group={group} />
    )
    const master = () => view.container.querySelector('[data-bot-progress-all-view-control]')
    expect(master()?.getAttribute('data-bot-progress-all-view-control')).toBe('detailed')
    expect(
      screen.getByRole('button', { name: '全部 Agent：详细' }).getAttribute('aria-pressed')
    ).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '全部 Agent：折叠' }))
    expect(master()?.getAttribute('data-bot-progress-all-view-control')).toBe('collapsed')
    for (const card of view.container.querySelectorAll('[data-bot-progress-key]')) {
      expect(card.getAttribute('data-bot-progress-view')).toBe('collapsed')
    }
    expect(readBotProgressViewModes()).toEqual({ '*': 'collapsed' })
    fireEvent.click(screen.getByRole('button', { name: 'Alice：详细' }))
    expect(master()?.getAttribute('data-bot-progress-all-view-control')).toBe('mixed')
    expect(
      screen.getByRole('button', { name: '全部 Agent：折叠' }).getAttribute('aria-pressed')
    ).toBe('false')
    expect(
      screen.getByRole('button', { name: '全部 Agent：详细' }).getAttribute('aria-pressed')
    ).toBe('false')
    expect(
      view.container
        .querySelector('[data-bot-progress-key="local:a"]')
        ?.getAttribute('data-bot-progress-view')
    ).toBe('detailed')
    expect(
      view.container
        .querySelector('[data-bot-progress-key="local:b"]')
        ?.getAttribute('data-bot-progress-view')
    ).toBe('collapsed')
    expect(progressViewModeFor(readBotProgressViewModes(), 'new-later-member')).toBe('collapsed')
    fireEvent.click(screen.getByRole('button', { name: '全部 Agent：精简' }))
    expect(readBotProgressViewModes()).toEqual({ '*': 'compact' })
    for (const card of view.container.querySelectorAll('[data-bot-progress-key]')) {
      expect(card.getAttribute('data-bot-progress-view')).toBe('compact')
    }
    view.unmount()
    const reopened = render(
      <BotGroupProgressBoard members={[alice, bob]} reads={reads} group={group} />
    )
    expect(
      reopened.container
        .querySelector('[data-bot-progress-key="local:a"]')
        ?.getAttribute('data-bot-progress-view')
    ).toBe('compact')
    expect(
      reopened.container
        .querySelector('[data-bot-progress-all-view-control]')
        ?.getAttribute('data-bot-progress-all-view-control')
    ).toBe('compact')
  })

  it('adapts a card-body click to detailed vs the saved base mode, restoring compact/collapsed/detailed exactly on the next click', () => {
    publishBotGroupMemberSession({
      sessionId: 'session-a',
      agent: 'dsh',
      status: 'ready',
      isWorking: false,
      modelLabel: 'DeepSeek V4.1 Flash',
      context: { usedTokens: 100, windowTokens: 1000, percentage: 10, estimated: false },
      compactions: 0,
      latestCompaction: null,
      canReset: true,
      busy: false
    })
    const reads = [read(alice, {}), read(bob, {})]
    const group = {
      id: 'g',
      members: [
        { botId: 'a', sessionId: 'session-a' },
        { botId: 'b', sessionId: 'session-b' }
      ]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    const view = render(
      <BotGroupProgressBoard members={[alice, bob]} reads={reads} group={group} />
    )
    const card = () =>
      view.container.querySelector('[data-bot-progress-key="local:a"]') as HTMLElement
    const mode = () => card().getAttribute('data-bot-progress-view')
    // Base detailed: click folds; second click restores detailed.
    fireEvent.click(card())
    expect(mode()).toBe('collapsed')
    fireEvent.click(card())
    expect(mode()).toBe('detailed')
    // Reset controls are interactive children and must not trigger folding.
    fireEvent.click(screen.getByRole('button', { name: /重置此 Bot 上下文/ }))
    expect(card().querySelector('[data-bot-session-reset-confirm]')).toBeTruthy()
    expect(mode()).toBe('detailed')
    // Base compact: one click gives detailed, next restores compact; saved preference never becomes detailed.
    fireEvent.click(screen.getAllByRole('button', { name: 'Alice：精简' })[0]!)
    expect(mode()).toBe('compact')
    expect(readBotProgressViewModes()).toEqual({ 'local:a': 'compact' })
    fireEvent.click(card())
    expect(mode()).toBe('detailed')
    expect(readBotProgressViewModes()).toEqual({ 'local:a': 'compact' })
    fireEvent.click(card())
    expect(mode()).toBe('compact')
    expect(readBotProgressViewModes()).toEqual({ 'local:a': 'compact' })
    // Base collapsed: click opens detailed, next returns to collapsed.
    fireEvent.click(screen.getAllByRole('button', { name: 'Alice：折叠' })[0]!)
    expect(mode()).toBe('collapsed')
    fireEvent.click(card())
    expect(mode()).toBe('detailed')
    fireEvent.click(card())
    expect(mode()).toBe('collapsed')
    expect(readBotProgressViewModes()).toEqual({ 'local:a': 'collapsed' })
  })
})

describe('bot progress view preference storage', () => {
  it('defaults to detailed, round-trips per-card modes and ignores invalid entries', () => {
    expect(progressViewModeFor({}, 'a')).toBe('detailed')
    writeBotProgressViewModes({ a: 'compact', b: 'collapsed' })
    expect(readBotProgressViewModes()).toEqual({ a: 'compact', b: 'collapsed' })
    expect(isBotProgressViewMode('detailed')).toBe(true)
    expect(isBotProgressViewMode('expanded')).toBe(false)
    window.localStorage.setItem(
      'agftk.qkznjcooxw.tkzqrvk-aqx-v2',
      JSON.stringify({ a: 'collapsed', bad: 'tiny' })
    )
    expect(readBotProgressViewModes()).toEqual({ a: 'collapsed' })
    window.localStorage.setItem('agftk.qkznjcooxw.tkzqrvk-aqx-v2', '{broken')
    expect(readBotProgressViewModes()).toEqual({})
  })

  it('opens Bot settings from a right-click on an Agent collaboration card', async () => {
    const group = {
      id: 'g',
      members: [{ botId: 'a', sessionId: 'session-a' }]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    const { container } = render(
      <BotGroupProgressBoard members={[alice]} reads={[read(alice, {})]} group={group} />
    )
    const card = container.querySelector('[data-bot-progress-key="local:a"]')!
    fireEvent.contextMenu(card)
    const settings = await screen.findByRole('menuitem', { name: /Bot 设置|Bot settings/ })
    fireEvent.click(settings)
    await waitFor(() => expect(mocks.openBotSettings).toHaveBeenCalledWith('a'))
  })

  it('uses live session activity to show a green running dot and real in-progress counts without tracked Items', () => {
    publishBotGroupMemberSession({
      sessionId: 'session-live',
      agent: 'dsh',
      status: 'ready',
      isWorking: true,
      busy: true,
      canStop: true,
      context: null,
      compactions: 0,
      latestCompaction: null,
      canReset: false
    })
    const group = {
      id: 'g',
      members: [{ botId: 'a', sessionId: 'session-live' }]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    const { container } = render(
      <BotGroupProgressBoard members={[alice]} reads={[read(alice, {})]} group={group} />
    )
    const card = container.querySelector('[data-bot-progress-key="local:a"]')!
    expect(card.getAttribute('data-bot-progress')).toBe('working')
    expect(card.querySelector('[data-bot-progress-dot]')?.className).toContain('bg-emerald-500')
    expect(card.querySelector('[data-bot-running-icon]')).toBeTruthy()
    expect(card.textContent).toContain('进行中 1')
    expect(card.textContent).toContain('已完成 0')
    expect(card.textContent).toContain('未完成 1')
    expect(screen.getByText('1 个工作中')).toBeTruthy()
  })

  it('turns the dot green when an idle member session starts and returns grey after it stops', async () => {
    const group = {
      id: 'g',
      members: [{ botId: 'a', sessionId: 'session-transition' }]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    const { container } = render(
      <BotGroupProgressBoard members={[alice]} reads={[read(alice, {})]} group={group} />
    )
    const card = () => container.querySelector('[data-bot-progress-key="local:a"]') as HTMLElement
    expect(card().getAttribute('data-bot-progress')).toBe('idle')
    expect(card().querySelector('[data-bot-progress-dot]')?.className).not.toContain(
      'bg-emerald-500'
    )
    await act(async () => {
      publishBotGroupMemberSession({
        sessionId: 'session-transition',
        agent: 'dsh',
        status: 'ready',
        isWorking: true,
        busy: true,
        canStop: true,
        context: null,
        compactions: 0,
        latestCompaction: null,
        canReset: false
      })
    })
    expect(botGroupMemberSessionSnapshot('session-transition')?.isWorking).toBe(true)
    expect(getBotGroupMemberSessionsRevision()).toBeGreaterThan(0)
    expect(card().getAttribute('data-bot-progress')).toBe('working')
    expect(card().querySelector('[data-bot-progress-dot]')?.className).toContain('bg-emerald-500')
    expect(card().querySelector('[data-bot-running-icon]')).toBeTruthy()
    await act(async () => {
      clearBotGroupMemberSession('session-transition')
    })
    expect(card().getAttribute('data-bot-progress')).toBe('idle')
    expect(card().querySelector('[data-bot-progress-dot]')?.className).not.toContain(
      'bg-emerald-500'
    )
  })

  it('projects assigned durable task pool work into per-Bot in-progress, completed and unfinished counts', () => {
    collaborationMock.tasks = [
      {
        id: 'task-working',
        groupId: 'g',
        revision: 2,
        title: '实现模块 A',
        description: '',
        status: 'in_progress',
        assigneeBotId: 'a',
        progress: 40,
        weight: 1,
        priority: 'normal',
        parentTaskId: null,
        createdAt: 100,
        updatedAt: 200
      },
      {
        id: 'task-done',
        groupId: 'g',
        revision: 3,
        title: '整理接口文档',
        description: '',
        status: 'done',
        assigneeBotId: 'a',
        progress: 100,
        weight: 1,
        priority: 'normal',
        parentTaskId: null,
        createdAt: 100,
        updatedAt: 300,
        completedAt: 300
      },
      {
        id: 'task-review',
        groupId: 'g',
        revision: 2,
        title: '提交验收样例',
        description: '',
        status: 'review',
        assigneeBotId: 'a',
        progress: 95,
        weight: 1,
        priority: 'normal',
        parentTaskId: 'task-working',
        createdAt: 100,
        updatedAt: 250
      },
      {
        id: 'task-pending',
        groupId: 'g',
        revision: 1,
        title: '等待认领',
        description: '',
        status: 'pending',
        assigneeBotId: 'b',
        progress: 0,
        weight: 1,
        priority: 'normal',
        parentTaskId: null,
        createdAt: 100,
        updatedAt: 150
      }
    ]
    const group = {
      id: 'g',
      members: [
        { botId: 'a', sessionId: 'session-a' },
        { botId: 'b', sessionId: 'session-b' }
      ]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    const { container } = render(
      <BotGroupProgressBoard
        members={[alice, bob]}
        reads={[read(alice, {}), read(bob, {})]}
        group={group}
      />
    )
    const aliceCard = container.querySelector('[data-bot-progress-key="local:a"]')!
    // Durable work still open, but this Agent's live session is idle: counts stay, spinner must not run.
    expect(aliceCard.getAttribute('data-bot-progress')).toBe('needs-you')
    expect(aliceCard.querySelector('[data-bot-running-icon]')).toBeNull()
    const inboxRequests: unknown[] = []
    const inboxListener = (event: Event) => inboxRequests.push((event as CustomEvent).detail)
    window.addEventListener('orca:open-group-review-inbox', inboxListener)
    fireEvent.click(aliceCard.querySelector('[data-bot-review-inbox-trigger]')!)
    window.removeEventListener('orca:open-group-review-inbox', inboxListener)
    expect(inboxRequests).toEqual([{ groupId: 'g', botId: 'a' }])
    // Durable in_progress without a live session is waiting to continue, never reported as currently running.
    expect(aliceCard.textContent).toContain('待继续 1')
    expect(aliceCard.textContent).not.toContain('进行中 1')
    expect(aliceCard.textContent).toContain('已完成 1')
    expect(aliceCard.textContent).toContain('未完成 2')
    expect(aliceCard.textContent).toContain('实现模块 A')
    expect(aliceCard.textContent).toContain('最近完成')
    const bobCard = container.querySelector('[data-bot-progress-key="local:b"]')!
    expect(bobCard.textContent).toContain('进行中 0')
    expect(bobCard.textContent).toContain('已完成 0')
    expect(bobCard.textContent).toContain('未完成 1')
  })

  it('marks a paused Agent in its collaboration card without marking active members', () => {
    const paused = { ...alice, paused: true } as Bot
    const group = {
      id: 'g',
      members: [
        { botId: 'a', sessionId: 'session-paused-a' },
        { botId: 'b', sessionId: 'session-paused-b' }
      ]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    render(
      <BotGroupProgressBoard
        members={[paused, bob]}
        reads={[read(paused, {}), read(bob, {})]}
        group={group}
      />
    )
    const pausedCard = document.querySelector('[data-bot-progress-key="local:a"]')!
    const activeCard = document.querySelector('[data-bot-progress-key="local:b"]')!
    expect(pausedCard.querySelector('[data-bot-paused-badge]')?.textContent).toContain('暂停中')
    expect(pausedCard.querySelector('[data-bot-paused-badge]')?.getAttribute('title')).toContain(
      'Bot 已全局暂停'
    )
    expect(
      pausedCard.querySelector('[data-bot-paused-badge]')?.getAttribute('data-bot-paused-scope')
    ).toBe('global')
    expect(activeCard.querySelector('[data-bot-paused-badge]')).toBeNull()
  })

  it('marks a member paused only in this group while the same Bot stays active elsewhere', () => {
    const group = {
      id: 'g',
      members: [
        { botId: 'a', sessionId: 'session-scoped-a' },
        { botId: 'b', sessionId: 'session-scoped-b', paused: true }
      ]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    render(
      <BotGroupProgressBoard
        members={[alice, bob]}
        reads={[read(alice, {}), read(bob, {})]}
        group={group}
      />
    )
    const aliceCard = document.querySelector('[data-bot-progress-key="local:a"]')!
    const bobCard = document.querySelector('[data-bot-progress-key="local:b"]')!
    const badge = bobCard.querySelector('[data-bot-paused-badge]')
    expect(badge?.textContent).toContain('本群暂停')
    expect(badge?.getAttribute('data-bot-paused-scope')).toBe('group')
    expect(badge?.getAttribute('title')).toContain('其他群聊与 Home Chat 正常')
    expect(aliceCard.querySelector('[data-bot-paused-badge]')).toBeNull()
  })

  it('summarizes upstream workflow progress and expandable subagents on the live Agent card', async () => {
    const group = {
      id: 'g',
      members: [{ botId: 'a', sessionId: 'session-child-work' }]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    const { container } = render(
      <BotGroupProgressBoard members={[alice]} reads={[read(alice, {})]} group={group} />
    )
    await act(async () => {
      publishBotGroupMemberSession({
        sessionId: 'session-child-work',
        agent: 'claude',
        status: 'ready',
        isWorking: true,
        context: null,
        compactions: 0,
        latestCompaction: null,
        canReset: false,
        busy: true,
        childWork: {
          subagents: {
            total: 4,
            working: 1,
            completed: 2,
            failed: 1,
            other: 0,
            items: [
              { label: '架构审查', state: 'working', agentType: 'reviewer' },
              { label: '接口实现', state: 'completed' },
              { label: '风险核查', state: 'failed' }
            ]
          },
          workflows: {
            total: 1,
            running: 1,
            done: 0,
            failed: 0,
            items: [
              {
                id: 'workflow-1',
                name: '发布审查',
                state: 'running',
                done: 1,
                total: 3,
                running: 1,
                failed: 0,
                current: { position: 1, count: 2, title: '分析', done: 1, total: 2 },
                phases: [
                  { title: '分析', state: 'running', done: 1, total: 2, failed: 0 },
                  { title: '验证', state: 'queued', done: 0, total: 1, failed: 0 }
                ]
              }
            ]
          }
        }
      })
    })
    const card = container.querySelector('[data-bot-progress-key="local:a"]')!
    expect(card.querySelector('[data-bot-child-work-summary]')).toBeTruthy()
    const workflow = card.querySelector('[data-bot-child-workflow="running"]')!
    expect(workflow.textContent).toContain('发布审查')
    expect(workflow.textContent).toContain('阶段 1/2')
    expect(workflow.textContent).toContain('分析')
    expect(workflow.textContent).toContain('Agent 1/3')
    expect(workflow.querySelector('[data-bot-workflow-progress="33"]')).toBeTruthy()
    expect(workflow.querySelectorAll('[data-bot-workflow-phases] > div')).toHaveLength(2)
    const subagents = card.querySelector('[data-bot-child-workflow="subagents"]')!
    expect(subagents.textContent).toContain('子智能体')
    expect(subagents.textContent).toContain('4 个')
    expect(subagents.textContent).toContain('1 运行中')
    expect(subagents.textContent).toContain('2 已完成')
    expect(subagents.textContent).toContain('1 失败')
    expect(subagents.textContent).toContain('架构审查')
  })

  it('marks every active lead in lead mode and only the first strict executor in badges, waiting state and status text', () => {
    const carol = { id: 'c', hostId: 'local', name: 'Carol' } as Bot
    const group = {
      id: 'g',
      members: [
        { botId: 'a', sessionId: 'session-multi-a' },
        { botId: 'b', sessionId: 'session-multi-b' },
        { botId: 'c', sessionId: 'session-multi-c' }
      ]
    } as unknown as Parameters<typeof BotGroupProgressBoard>[0]['group']
    setBotGroupWorkflowMode('g', 'lead', 'a')
    toggleBotGroupLeadAgent('g', 'b')
    const renderBoard = () => (
      <BotGroupProgressBoard
        members={[alice, bob, carol]}
        reads={[read(alice, {}), read(bob, {}), read(carol, {})]}
        group={group}
      />
    )
    const view = render(renderBoard())
    const card = (key: string) =>
      view.container.querySelector(`[data-bot-progress-key="local:${key}"]`)!
    expect(
      view.container.querySelector('[data-bot-workflow-active="lead"]')?.textContent
    ).toContain('主 Agent：Alice、Bob')
    expect(card('a').querySelector('[data-bot-lead-badge]')?.textContent).toBe('主 Agent')
    expect(card('b').querySelector('[data-bot-lead-badge]')?.textContent).toBe('主 Agent')
    expect(card('c').querySelector('[data-bot-lead-badge]')).toBeNull()
    expect(card('a').querySelector('[data-bot-assignment="waiting"]')).toBeNull()
    expect(card('b').querySelector('[data-bot-assignment="waiting"]')).toBeNull()
    expect(card('c').querySelector('[data-bot-assignment="waiting"]')?.textContent).toContain(
      '分配任务：等待主 Agent 分配'
    )
    // Strict mode still has one executor: the first pick keeps the badge, later picks and members do not.
    setBotGroupWorkflowMode('g', 'strict')
    view.rerender(renderBoard())
    const strictText = view.container.querySelector(
      '[data-bot-workflow-active="strict"]'
    )?.textContent
    expect(strictText).toContain('执行 Agent：Alice')
    expect(strictText).not.toContain('Bob')
    expect(card('a').querySelector('[data-bot-lead-badge]')?.textContent).toBe('执行 Agent')
    expect(card('b').querySelector('[data-bot-lead-badge]')).toBeNull()
    expect(card('c').querySelector('[data-bot-lead-badge]')).toBeNull()
    expect(card('b').querySelector('[data-bot-assignment="waiting"]')).toBeNull()
  })
})
