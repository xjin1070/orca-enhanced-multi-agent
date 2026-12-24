// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BotSidebarSubsectionLabel } from './BotSidebarSubsectionLabel'
import { separateBotSidebarSections } from './bot-sidebar-sections'
import {
  readCollapsedBotSidebarSections,
  toggledBotSidebarSections,
  writeCollapsedBotSidebarSections
} from './bot-sidebar-section-collapse'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('separateBotSidebarSections', () => {
  it('moves group chats after every individual Bot row and folder while keeping order inside each section', () => {
    const entries = [
      { id: 'g1', kind: 'group' as const },
      { id: 'b1', kind: 'bot' as const },
      { id: 'g2', kind: 'group' as const },
      { id: 'f1', kind: 'folder' as const },
      { id: 'b2', kind: 'bot' as const }
    ]
    expect(separateBotSidebarSections(entries).map((entry) => entry.id)).toEqual([
      'b1',
      'f1',
      'b2',
      'g1',
      'g2'
    ])
  })

  it('keeps the original array when already separated or only one kind exists', () => {
    const entries = [
      { id: 'b1', kind: 'bot' as const },
      { id: 'g1', kind: 'group' as const }
    ]
    expect(separateBotSidebarSections(entries)).toBe(entries)
    const groupsOnly = [{ id: 'g1', kind: 'group' as const }]
    expect(separateBotSidebarSections(groupsOnly)).toBe(groupsOnly)
  })
})

describe('BotSidebarSubsectionLabel', () => {
  it('renders clickable chevron headings with counts and expanded/collapsed state', () => {
    const onToggle = vi.fn()
    const { container, rerender } = render(
      <BotSidebarSubsectionLabel kind="bots" count={7} collapsed={false} onToggle={onToggle} />
    )
    const bots = screen.getByRole('button', { name: /单个 Bot（7），已展开/ })
    expect(bots.getAttribute('aria-expanded')).toBe('true')
    expect(bots.getAttribute('data-collapsed')).toBeNull()
    expect(screen.getByText('单个 Bot')).toBeTruthy()
    expect(screen.getByText('7')).toBeTruthy()
    expect(container.querySelector('[data-bot-sidebar-subsection="bots"]')).toBeTruthy()
    fireEvent.click(bots)
    expect(onToggle).toHaveBeenCalledTimes(1)
    rerender(
      <BotSidebarSubsectionLabel kind="groups" count={2} collapsed={true} onToggle={onToggle} />
    )
    const groups = screen.getByRole('button', { name: /Agent 协作（2），已折叠/ })
    expect(groups.getAttribute('aria-expanded')).toBe('false')
    expect(groups.getAttribute('data-collapsed')).toBe('')
    expect(screen.getByText('Agent 协作')).toBeTruthy()
    expect(screen.getByText('2')).toBeTruthy()
    fireEvent.click(groups)
    expect(onToggle).toHaveBeenCalledTimes(2)
  })
})

describe('bot sidebar section collapse storage', () => {
  it('toggles one section without changing the other and round-trips only valid sections', () => {
    expect(readCollapsedBotSidebarSections().size).toBe(0)
    const one = toggledBotSidebarSections(new Set(), 'groups')
    expect([...one]).toEqual(['groups'])
    writeCollapsedBotSidebarSections(one)
    expect([...readCollapsedBotSidebarSections()]).toEqual(['groups'])
    const both = toggledBotSidebarSections(one, 'bots')
    expect(both.has('groups')).toBe(true)
    expect(both.has('bots')).toBe(true)
    expect(toggledBotSidebarSections(both, 'groups').has('groups')).toBe(false)
    window.localStorage.setItem(
      'bot-sidebar-collapsed-sections-v1',
      JSON.stringify(['bots', 'bogus'])
    )
    expect([...readCollapsedBotSidebarSections()]).toEqual(['bots'])
    window.localStorage.setItem('bot-sidebar-collapsed-sections-v1', '{broken')
    expect(readCollapsedBotSidebarSections().size).toBe(0)
  })
})
