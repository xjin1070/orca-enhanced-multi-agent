// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { botGroupFaces } from '../../../../shared/bots/groups/bot-group-face-layout'
import { BotGroupFaces } from './groups/BotGroupFaces'

vi.mock('./avatars/BotAvatar', () => ({
  BotAvatar: ({ bot, className }: { bot: Bot; className?: string }) => (
    <span data-testid={`avatar-${bot.name}`} className={className} />
  ),
  BotAvatarTile: () => <span />
}))

afterEach(cleanup)

describe('BotGroupFaces paused indicator', () => {
  it('overlays a pause marker only on paused group members while keeping all faces in the header', () => {
    const active = { id: 'active', name: 'Active', paused: false } as Bot
    const paused = { id: 'paused', name: 'Paused', paused: true } as Bot
    render(
      <BotGroupFaces faces={botGroupFaces([active, paused], (bot) => bot.id)} className="size-7" />
    )
    const marker = screen.getByRole('img', { name: '暂停中' })
    expect(marker.getAttribute('data-group-face-paused')).toBe('paused')
    expect(marker.getAttribute('title')).toContain('保留在群聊中')
    expect(screen.getByTestId('avatar-Paused').className).toContain('opacity-40')
    expect(screen.getByTestId('avatar-Active').className).not.toContain('opacity-40')
    expect(screen.getAllByTestId(/^avatar-/)).toHaveLength(2)
  })

  it('overlays the pause marker for a member paused only in this group without changing its global state', () => {
    const member = { id: 'scoped', name: 'Scoped', paused: false } as Bot
    render(
      <BotGroupFaces
        faces={botGroupFaces([member], (bot) => bot.id)}
        className="size-7"
        pausedBotIds={new Set(['scoped'])}
      />
    )
    expect(screen.getByRole('img', { name: '暂停中' }).getAttribute('data-group-face-paused')).toBe(
      'scoped'
    )
    expect(screen.getByTestId('avatar-Scoped').className).toContain('opacity-40')
    expect(member.paused).toBe(false)
  })
})
