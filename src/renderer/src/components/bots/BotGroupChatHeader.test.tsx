// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { BotGroupChatHeader } from './groups/BotGroupChatHeader'

const mocks = vi.hoisted(() => ({
  openBotSettings: vi.fn(),
  updateBot: vi.fn(async () => undefined),
  setGroupPaused: vi.fn(async () => undefined)
}))
vi.mock('./bot-settings-open', () => ({ openBotSettings: mocks.openBotSettings }))
vi.mock('@/lib/bot-catalog', () => ({ updateBot: mocks.updateBot }))
vi.mock('../../lib/bot-group-member-pause', () => ({
  setBotGroupMemberPaused: mocks.setGroupPaused
}))

const members = [
  {
    id: 'agy',
    hostId: 'local',
    name: 'Agy',
    avatar: null,
    avatarColor: null,
    avatarOutfit: null,
    paused: false
  },
  {
    id: 'claude',
    hostId: 'local',
    name: 'Claudebot',
    avatar: null,
    avatarColor: null,
    avatarOutfit: null,
    paused: true
  },
  {
    id: 'gpt',
    hostId: 'local',
    name: 'Gptbot',
    avatar: null,
    avatarColor: null,
    avatarOutfit: null,
    paused: false
  }
] as unknown as Bot[]

const group = {
  id: 'g',
  members: [
    { botId: 'agy', sessionId: 'session-agy' },
    { botId: 'claude', sessionId: 'session-claude' },
    { botId: 'gpt', sessionId: 'session-gpt', paused: true }
  ]
} as unknown as Parameters<typeof BotGroupChatHeader>[0]['group']

vi.mock('./use-bot-group-members', () => ({ useBotGroupMembers: () => members }))
vi.mock('./BotGroupFaces', () => ({ BotGroupFaces: () => <span data-testid="faces" /> }))
vi.mock('./avatars/BotAvatar', () => ({
  BotAvatar: ({ bot }: { bot: Bot }) => <span data-testid={`avatar-${bot.name}`} />
}))
vi.mock('./BotGroupTraceModeControl', () => ({ BotGroupTraceModeControl: () => null }))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('BotGroupChatHeader output filter', () => {
  it('shows All plus one clickable avatar chip per member and reports selection changes', () => {
    const onSelectBot = vi.fn()
    const { container, rerender } = render(
      <BotGroupChatHeader
        group={group}
        title="逆变焊接电源主电路设计"
        selectedBotId={null}
        onSelectBot={onSelectBot}
      />
    )
    expect(container.querySelector('[data-bot-group-output-filter]')).toBeTruthy()
    const all = screen.getByRole('button', { name: '全部' })
    expect(all.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('avatar-Agy')).toBeTruthy()
    expect(screen.getByTestId('avatar-Claudebot')).toBeTruthy()
    const pausedChip = screen.getByRole('button', { name: '只看 Claudebot 的输出' })
    expect(pausedChip.querySelector('[data-bot-member-paused-mark="claude"]')).toBeTruthy()
    expect(pausedChip.querySelector('[data-bot-member-paused-label="claude"]')?.textContent).toBe(
      '暂停中'
    )
    const scopedChip = screen.getByRole('button', { name: '只看 Gptbot 的输出' })
    expect(scopedChip.querySelector('[data-bot-member-paused-mark="gpt"]')).toBeTruthy()
    expect(scopedChip.querySelector('[data-bot-member-paused-label="gpt"]')?.textContent).toBe(
      '本群暂停'
    )
    expect(
      screen
        .getByRole('button', { name: '只看 Agy 的输出' })
        .querySelector('[data-bot-member-paused-label]')
    ).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '只看 Agy 的输出' }))
    expect(onSelectBot).toHaveBeenLastCalledWith('agy')
    rerender(
      <BotGroupChatHeader
        group={group}
        title="逆变焊接电源主电路设计"
        selectedBotId="agy"
        onSelectBot={onSelectBot}
      />
    )
    expect(
      screen.getByRole('button', { name: '只看 Agy 的输出' }).getAttribute('aria-pressed')
    ).toBe('true')
    expect(all.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: '只看 Agy 的输出' }))
    expect(onSelectBot).toHaveBeenLastCalledWith(null)
    fireEvent.click(all)
    expect(onSelectBot).toHaveBeenLastCalledWith(null)
  })

  it('opens Bot settings from a member chip context menu without changing the output filter', async () => {
    const onSelectBot = vi.fn()
    render(
      <BotGroupChatHeader
        group={group}
        title="测试群"
        selectedBotId={null}
        onSelectBot={onSelectBot}
      />
    )
    const chip = screen.getByRole('button', { name: '只看 Agy 的输出' })
    fireEvent.contextMenu(chip)
    const settings = await screen.findByRole('menuitem', { name: /Bot 设置|Bot settings/ })
    fireEvent.click(settings)
    await waitFor(() => expect(mocks.openBotSettings).toHaveBeenCalledWith('agy'))
    expect(onSelectBot).not.toHaveBeenCalled()
  })

  it('offers a group-only pause action without calling the global bot update', async () => {
    const onSelectBot = vi.fn()
    render(
      <BotGroupChatHeader
        group={group}
        title="测试群"
        selectedBotId={null}
        onSelectBot={onSelectBot}
      />
    )
    fireEvent.contextMenu(screen.getByRole('button', { name: '只看 Agy 的输出' }))
    const pauseHere = await screen.findByRole('menuitem', { name: '仅在当前群聊暂停' })
    fireEvent.click(pauseHere)
    await waitFor(() => expect(mocks.setGroupPaused).toHaveBeenCalledWith(group, 'agy', true))
    expect(mocks.updateBot).not.toHaveBeenCalled()
    expect(onSelectBot).not.toHaveBeenCalled()
  })

  it('shows resume for a member paused only in this group', async () => {
    render(
      <BotGroupChatHeader group={group} title="测试群" selectedBotId={null} onSelectBot={vi.fn()} />
    )
    fireEvent.contextMenu(screen.getByRole('button', { name: '只看 Gptbot 的输出' }))
    expect(await screen.findByRole('menuitem', { name: '恢复当前群聊任务' })).toBeTruthy()
  })
})
