import { afterEach, expect, it, vi } from 'vitest'
import {
  readCodexThreadId,
  readCodexTurnErrorMessage,
  readCodexTurnId,
  readCodexTurnStatus
} from '../../app-server/codex-structured-thread-facts'
import {
  codexTurnLifecycleState,
  codexTurnOutcome
} from '../journal/codex-structured-journal-translation-turns'
import { applyCodexNativeTurnFault } from './codex-native-turn-fault'
import type { CodexStructuredSessionEvent } from '../session-lifecycle/codex-structured-session-state'

const SESSION = { threadId: 'thread-1' }
afterEach(() => vi.unstubAllEnvs())

function completedParams(turn: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    thread: { id: 'thread-1' },
    turn: { id: 'turn-1', status: 'completed', durationMs: 125, ...turn }
  }
}

function resultParams(event: CodexStructuredSessionEvent): unknown {
  expect(event.type).toBe('notification')
  if (event.type !== 'notification') {
    throw new Error('expected notification')
  }
  return event.params
}

function completionEvent(
  options: { threadId?: string; method?: string; params?: Record<string, unknown> } = {}
): CodexStructuredSessionEvent {
  return {
    type: 'notification',
    sessionId: 'session-1',
    threadId: options.threadId ?? 'thread-1',
    method: options.method ?? 'turn/completed',
    params: options.params ?? completedParams()
  }
}

it('is an exact-env no-op for non-cancel/fail values and returns the original event', () => {
  const event = completionEvent()
  for (const value of ['', 'withhold-completion', 'CANCEL', 'true', 'fail ']) {
    vi.stubEnv('ORCA_TEAM_NATIVE_FAULT', value)
    expect(applyCodexNativeTurnFault(SESSION, event)).toBe(event)
  }
  vi.stubEnv('ORCA_TEAM_NATIVE_FAULT', 'fail')
  expect(readCodexTurnStatus(resultParams(applyCodexNativeTurnFault(SESSION, event)))).toBe(
    'failed'
  )
})

it('clones a completed root turn into the canonical Codex interruption shape', () => {
  const event = completionEvent({ params: completedParams({ error: { message: 'stale error' } }) })
  const faulted = applyCodexNativeTurnFault(SESSION, event, 'cancel')
  expect(faulted).not.toBe(event)
  expect(event).toMatchObject({ params: { turn: { status: 'completed' } } })
  expect(faulted).toMatchObject({
    type: 'notification',
    method: 'turn/completed',
    params: { turn: { id: 'turn-1', status: 'interrupted', durationMs: 125 } }
  })
  expect(readCodexThreadId(resultParams(faulted))).toBe('thread-1')
  expect(readCodexTurnId(resultParams(faulted))).toBe('turn-1')
  expect(readCodexTurnStatus(resultParams(faulted))).toBe('interrupted')
  expect(readCodexTurnErrorMessage(resultParams(faulted))).toBeNull()
  expect(codexTurnLifecycleState(readCodexTurnStatus(resultParams(faulted)))).toBe('interrupted')
  expect(codexTurnOutcome(readCodexTurnStatus(resultParams(faulted)))).toBe('cancellation')
})

it('clones a completed root turn into the canonical Codex failure shape', () => {
  const event = completionEvent()
  const faulted = applyCodexNativeTurnFault(SESSION, event, 'fail')
  expect(faulted).not.toBe(event)
  expect(event).toMatchObject({ params: { turn: { id: 'turn-1', status: 'completed' } } })
  expect(faulted).toMatchObject({
    type: 'notification',
    method: 'turn/completed',
    params: {
      turn: {
        id: 'turn-1',
        status: 'failed',
        durationMs: 125,
        error: { message: 'FAULT_DRILL: native failure' }
      }
    }
  })
  expect(readCodexTurnId(resultParams(faulted))).toBe('turn-1')
  expect(readCodexTurnStatus(resultParams(faulted))).toBe('failed')
  expect(readCodexTurnErrorMessage(resultParams(faulted))).toBe('FAULT_DRILL: native failure')
  expect(codexTurnLifecycleState(readCodexTurnStatus(resultParams(faulted)))).toBe('completed')
  expect(codexTurnOutcome(readCodexTurnStatus(resultParams(faulted)))).toBe('failure')
})

it.each([
  ['a real failed completion', completionEvent({ params: completedParams({ status: 'failed' }) })],
  [
    'a real interrupted completion',
    completionEvent({ params: completedParams({ status: 'interrupted' }) })
  ],
  [
    'an in-progress status at completion',
    completionEvent({ params: completedParams({ status: 'inProgress' }) })
  ],
  [
    'a child thread event',
    completionEvent({
      threadId: 'child-thread',
      params: { threadId: 'child-thread', ...completedParams() }
    })
  ],
  [
    'a child thread payload on the root event',
    completionEvent({
      params: { threadId: 'child-thread', turn: { id: 'turn-1', status: 'completed' } }
    })
  ],
  ['a non-completion notification', completionEvent({ method: 'turn/started' })],
  [
    'a legacy top-level completion without a nested turn',
    completionEvent({ params: { threadId: 'thread-1', turnId: 'turn-1', status: 'completed' } })
  ],
  [
    'a nested completion without a turn id',
    completionEvent({ params: { thread: { id: 'thread-1' }, turn: { status: 'completed' } } })
  ]
] as const)('leaves %s unchanged for both fault modes', (_label, event) => {
  for (const mode of ['cancel', 'fail'] as const) {
    expect(applyCodexNativeTurnFault(SESSION, event, mode)).toBe(event)
  }
})
