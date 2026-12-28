// @vitest-environment happy-dom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { NativeChatReplyQuoteChip } from './NativeChatReplyQuoteChip'

afterEach(cleanup)

it('opens a scrollable preview on hover with the full stored excerpt, not only the one-line summary', async () => {
  const excerpt = [
    '第一段：问题背景与限制条件。',
    '第二段：完整实现方案。',
    '第三段：验证结果与剩余风险。'
  ].join('\n')
  render(<NativeChatReplyQuoteChip quote={{ author: 'agent', label: 'DS', excerpt, rest: '' }} />)
  const trigger = document.querySelector('[data-native-chat-reply-chip]')!
  expect(trigger.textContent).toContain('第一段：问题背景与限制条件。')
  expect(trigger.textContent).not.toContain('第三段：验证结果与剩余风险。')
  fireEvent.pointerEnter(trigger, { pointerType: 'mouse' })
  await waitFor(() =>
    expect(document.querySelector('[data-native-chat-reply-preview]')).not.toBeNull()
  )
  const preview = document.querySelector('[data-native-chat-reply-preview]') as HTMLElement
  expect(preview.textContent).toContain('第二段：完整实现方案。')
  expect(preview.textContent).toContain('第三段：验证结果与剩余风险。')
  expect(preview.className).toContain('overflow-y-auto')
  expect(preview.className).toContain('scrollbar-sleek')
  expect(preview.hasAttribute('tabindex')).toBe(true)
})
