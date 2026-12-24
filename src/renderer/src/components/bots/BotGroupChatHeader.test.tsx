// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { BotGroupChatHeader } from './BotGroupChatHeader'

const members = [
  { id: 'agy', hostId: 'local', name: 'Agy', avatar: null, avatarColor: null, avatarOutfit: null },
  {
    id: 'claude',
    hostId: 'local',
    name: 'Claudebot',
    avatar: null,
    avatarColor: null,
    avatarOutfit: null
  }
] as unknown as Bot[]

vi.mock('./use-bot-group-members', () => ({ useBotGroupMembers: () => members }))
vi.mock('./BotGroupFaces', () => ({ BotGroupFaces: () => <span data-testid="faces" /> }))
vi.mock('./BotAvatar', () => ({
  BotAvatar: ({ bot }: { bot: Bot }) => <span data-testid={`avatar-${bot.name}`} />
}))
vi.mock('./BotGroupTraceModeControl', () => ({ BotGroupTraceModeControl: () => null }))

afterEach(cleanup)

describe('BotGroupChatHeader output filter', () => {
  it('shows All plus one clickable avatar chip per member and reports selection changes', () => {
    const onSelectBot = vi.fn()
    const group = {} as Parameters<typeof BotGroupChatHeader>[0]['group']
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
})
