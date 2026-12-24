// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { BotGroupTaskPool } from './BotGroupTaskPool'

vi.mock('./bot-group-collaboration-store', () => ({
  useBotGroupCollaboration: () => ({
    snapshot: {
      groupId: 'g1',
      announcement: null,
      reads: [],
      tasks: [],
      cards: [],
      cardDeliveries: [],
      totalProgress: 0,
      updatedAt: 0
    },
    error: undefined
  }),
  refreshBotGroupCollaboration: vi.fn(),
  collaborationActions: { createTask: vi.fn(), updateTask: vi.fn(), stopTask: vi.fn() }
}))

const group = { id: 'g1', members: [] } as unknown as BotGroup
afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

describe('BotGroupTaskPool docked panel', () => {
  it('docks to the right edge and resizes width/height from its borders', () => {
    render(<BotGroupTaskPool group={group} members={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /任务池/ }))
    const panel = screen.getByRole('dialog', { name: '本群任务池' })
    expect(panel.getAttribute('aria-modal')).toBe('false')
    expect(panel.className).toContain('fixed')
    expect(panel.style.left).toBe('604px')
    expect(panel.style.top).toBe('56px')
    expect(panel.style.width).toBe('420px')
    expect(panel.style.height).toBe('640px')
    const left = panel.querySelector('[data-task-pool-resize="left"]')!
    expect(left.className).toContain('cursor-ew-resize')
    fireEvent.mouseDown(left, { button: 0, clientX: 420, clientY: 120 })
    fireEvent.mouseMove(window, { clientX: 300, clientY: 120 })
    expect(panel.style.width).toBe('540px')
    fireEvent.mouseUp(window)
    const bottom = panel.querySelector('[data-task-pool-resize="bottom"]')!
    expect(bottom.className).toContain('cursor-ns-resize')
    fireEvent.mouseDown(bottom, { button: 0, clientY: 640 })
    fireEvent.mouseMove(window, { clientY: 700 })
    expect(panel.style.height).toBe('700px')
    fireEvent.mouseUp(window)
  })
  it('stays open outside while pinned and closes outside after unpin; content scrolls independently', async () => {
    render(<BotGroupTaskPool group={group} members={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /任务池/ }))
    const panel = screen.getByRole('dialog', { name: '本群任务池' })
    const scroller = panel.querySelector('[data-task-pool-scroll]')!
    expect(scroller.className).toContain('overflow-y-auto')
    expect(scroller.className).toContain('overscroll-contain')
    fireEvent.click(screen.getByRole('button', { name: '固定任务池' }))
    expect(
      screen.getByRole('button', { name: '取消固定任务池' }).getAttribute('aria-pressed')
    ).toBe('true')
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog', { name: '本群任务池' })).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '取消固定任务池' }))
    fireEvent.pointerDown(document.body)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '本群任务池' })).toBeNull())
  })
  it('drags freely inside the chat pane, merges into the right region and drags back out', async () => {
    const sidebar = document.createElement('div')
    sidebar.setAttribute('data-bot-collaboration-sidebar', '')
    sidebar.getBoundingClientRect = () =>
      ({
        left: 800,
        top: 0,
        right: 1024,
        bottom: 768,
        width: 224,
        height: 768,
        x: 800,
        y: 0,
        toJSON: () => ({})
      }) as DOMRect
    document.body.appendChild(sidebar)
    render(<BotGroupTaskPool group={group} members={[]} />)
    fireEvent.click(screen.getByRole('button', { name: /任务池/ }))
    let panel = screen.getByRole('dialog', { name: '本群任务池' })
    let handle = panel.querySelector('[data-task-pool-drag-handle]')!
    fireEvent.mouseDown(handle, { button: 0, clientX: 650, clientY: 70 })
    fireEvent.mouseMove(window, { clientX: 500, clientY: 180 })
    expect(panel.getAttribute('data-task-pool-dock')).toBe('floating')
    expect(panel.style.left).toBe('454px')
    expect(panel.style.top).toBe('128px')
    fireEvent.mouseUp(window, { clientX: 500, clientY: 180 })
    handle = panel.querySelector('[data-task-pool-drag-handle]')!
    fireEvent.mouseDown(handle, { button: 0, clientX: 500, clientY: 180 })
    fireEvent.mouseMove(window, { clientX: 850, clientY: 250 })
    expect(screen.getByText('松开并合并到右侧协作区')).toBeTruthy()
    fireEvent.mouseUp(window, { clientX: 850, clientY: 250 })
    await waitFor(() =>
      expect(
        screen.getByRole('dialog', { name: '本群任务池' }).getAttribute('data-task-pool-dock')
      ).toBe('sidebar')
    )
    panel = screen.getByRole('dialog', { name: '本群任务池' })
    expect(sidebar.firstElementChild?.hasAttribute('data-bot-task-pool-slot')).toBe(true)
    expect(sidebar.firstElementChild?.contains(panel)).toBe(true)
    expect(panel.className).toContain('relative')
    handle = panel.querySelector('[data-task-pool-drag-handle]')!
    fireEvent.mouseDown(handle, { button: 0, clientX: 850, clientY: 220 })
    fireEvent.mouseMove(window, { clientX: 500, clientY: 300 })
    expect(
      screen.getByRole('dialog', { name: '本群任务池' }).getAttribute('data-task-pool-dock')
    ).toBe('floating')
    fireEvent.mouseUp(window, { clientX: 500, clientY: 300 })
    panel = screen.getByRole('dialog', { name: '本群任务池' })
    expect(panel.getAttribute('data-task-pool-dock')).toBe('floating')
    expect(panel.className).toContain('fixed')
    await waitFor(() => expect(sidebar.firstElementChild).toBeNull())
    sidebar.remove()
  })
})
