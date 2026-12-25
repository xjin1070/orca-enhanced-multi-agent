// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { nativeChatContextMenuOwnedByTarget } from './use-native-chat-context-menu'

afterEach(() => {
  document.body.innerHTML = ''
})

it('lets only explicitly owned nested menus bypass the chat capture handler', () => {
  document.body.innerHTML = [
    '<div data-native-chat-root>',
    '  <span data-native-chat-context-menu-ignore=""><button data-test-file="output"><span data-test-label="name">report.md</span></button></span>',
    '  <div data-test-file="chat"><span data-test-label="chat">ordinary message</span></div>',
    '</div>'
  ].join('')
  const output = document.querySelector('[data-test-file="output"]')
  const outputLabel = document.querySelector('[data-test-label="name"]')
  const chat = document.querySelector('[data-test-file="chat"]')
  const chatLabel = document.querySelector('[data-test-label="chat"]')
  expect(nativeChatContextMenuOwnedByTarget(output)).toBe(true)
  expect(nativeChatContextMenuOwnedByTarget(outputLabel)).toBe(true)
  expect(nativeChatContextMenuOwnedByTarget(chat)).toBe(false)
  expect(nativeChatContextMenuOwnedByTarget(chatLabel)).toBe(false)
  expect(nativeChatContextMenuOwnedByTarget(null)).toBe(false)
})
