// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BotGroupConversationWidthHandles } from './BotGroupConversationWidthHandles'
import {
  BOT_GROUP_CONVERSATION_DEFAULT_WIDTH,
  BOT_GROUP_CONVERSATION_MAX_WIDTH,
  BOT_GROUP_CONVERSATION_MIN_WIDTH,
  botGroupConversationWidthForKey,
  clampBotGroupConversationWidth
} from './bot-group-conversation-width'

afterEach(cleanup)

it('clamps conversation width and maps either edge keyboard keys to outward widening', () => {
  expect(clampBotGroupConversationWidth(100)).toBe(BOT_GROUP_CONVERSATION_MIN_WIDTH)
  expect(clampBotGroupConversationWidth(99999)).toBe(BOT_GROUP_CONVERSATION_MAX_WIDTH)
  expect(clampBotGroupConversationWidth(736.4)).toBe(736)
  expect(botGroupConversationWidthForKey('ArrowRight', 736, 'right')).toBe(752)
  expect(botGroupConversationWidthForKey('ArrowLeft', 736, 'left')).toBe(752)
  expect(botGroupConversationWidthForKey('ArrowLeft', 736, 'right')).toBe(720)
  expect(botGroupConversationWidthForKey('ArrowRight', 736, 'left')).toBe(720)
  expect(botGroupConversationWidthForKey('ArrowRight', 736, 'right', true)).toBe(800)
  expect(botGroupConversationWidthForKey('Home', 900, 'left')).toBe(
    BOT_GROUP_CONVERSATION_MIN_WIDTH
  )
  expect(botGroupConversationWidthForKey('End', 900, 'right')).toBe(
    BOT_GROUP_CONVERSATION_MAX_WIDTH
  )
  expect(botGroupConversationWidthForKey('Enter', 900, 'right')).toBeNull()
})

it('drags and keys the centered content column without any sidebar width input', () => {
  const onChange = vi.fn()
  const view = render(<BotGroupConversationWidthHandles width={736} onChange={onChange} />)
  const left = view.container.querySelector(
    '[data-bot-conversation-width-handle="left"]'
  ) as HTMLElement
  const right = view.container.querySelector(
    '[data-bot-conversation-width-handle="right"]'
  ) as HTMLElement
  expect(left.getAttribute('role')).toBe('separator')
  expect(right.getAttribute('aria-valuenow')).toBe('736')
  expect(view.container.querySelector('[data-bot-conversation-width-grip="left"]')).not.toBeNull()
  expect(view.container.querySelector('[data-bot-conversation-width-grip="right"]')).not.toBeNull()
  fireEvent.keyDown(right, { key: 'ArrowRight' })
  expect(onChange).toHaveBeenLastCalledWith(752)
  fireEvent.keyDown(left, { key: 'ArrowLeft', shiftKey: true })
  expect(onChange).toHaveBeenLastCalledWith(800)
  fireEvent.doubleClick(right)
  expect(onChange).toHaveBeenLastCalledWith(BOT_GROUP_CONVERSATION_DEFAULT_WIDTH)

  const column = view.container.querySelector('[data-bot-conversation-width-column]') as HTMLElement
  column.getBoundingClientRect = () => ({
    width: 736,
    height: 500,
    left: 100,
    top: 0,
    right: 836,
    bottom: 500,
    x: 100,
    y: 0,
    toJSON: () => ({})
  })
  fireEvent.pointerDown(right, { button: 0, clientX: 100 })
  fireEvent.pointerMove(window, { clientX: 180 })
  expect(onChange).toHaveBeenLastCalledWith(816)
  fireEvent.pointerUp(window)
  onChange.mockClear()
  fireEvent.pointerDown(left, { button: 0, clientX: 100 })
  fireEvent.pointerMove(window, { clientX: 20 })
  expect(onChange).toHaveBeenLastCalledWith(816)
  fireEvent.pointerUp(window)
  expect(screen.getAllByRole('separator')).toHaveLength(2)
})
