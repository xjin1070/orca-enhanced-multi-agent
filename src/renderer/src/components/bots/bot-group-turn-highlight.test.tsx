// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  BOT_GROUP_TURN_HIGHLIGHT_MS,
  flashBotGroupTurn,
  resetBotGroupTurnHighlightForTests,
  useBotGroupTurnHighlight
} from './bot-group-turn-highlight'

function Probe({ operationId }: { operationId: string }): React.JSX.Element {
  const active = useBotGroupTurnHighlight(operationId)
  return <span data-test-probe={operationId} data-active={active ? 'true' : 'false'} />
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  resetBotGroupTurnHighlightForTests()
  vi.useRealTimers()
})

it('highlights only the located Agent turn and fades it out after the brief interval', () => {
  const view = render(
    <>
      <Probe operationId="reply-a" />
      <Probe operationId="reply-b" />
    </>
  )
  const probe = (id: string) =>
    view.container.querySelector(`[data-test-probe="${id}"]`)?.getAttribute('data-active')
  expect(probe('reply-a')).toBe('false')
  act(() => flashBotGroupTurn('reply-a'))
  expect(probe('reply-a')).toBe('true')
  expect(probe('reply-b')).toBe('false')
  act(() => vi.advanceTimersByTime(BOT_GROUP_TURN_HIGHLIGHT_MS - 1))
  expect(probe('reply-a')).toBe('true')
  act(() => vi.advanceTimersByTime(1))
  expect(probe('reply-a')).toBe('false')
  act(() => flashBotGroupTurn('reply-b'))
  expect(probe('reply-a')).toBe('false')
  expect(probe('reply-b')).toBe('true')
})
