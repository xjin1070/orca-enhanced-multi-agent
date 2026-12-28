import { afterEach, expect, it, vi } from 'vitest'
import { applyClaudeNativeTurnFault } from './claude-native-turn-fault'
import { claudeResultOutcome } from './claude-result-outcome'
import { claudeTurnEndForResult } from './claude-turn-lifecycle-item'

afterEach(() => vi.unstubAllEnvs())

function successResult(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 'result',
    subtype: 'success',
    is_error: false,
    terminal_reason: 'completed',
    result: 'Provider answer',
    session_id: 'provider-session',
    uuid: 'provider-turn',
    duration_ms: 125,
    parent_tool_use_id: null,
    ...extra
  }
}

it('is an exact-env no-op for non-cancel/fail values and returns the original result', () => {
  const message = successResult()
  for (const value of ['', 'withhold-completion', 'CANCEL', 'true', 'fail ']) {
    vi.stubEnv('ORCA_TEAM_NATIVE_FAULT', value)
    expect(applyClaudeNativeTurnFault(message)).toBe(message)
  }
  vi.stubEnv('ORCA_TEAM_NATIVE_FAULT', 'cancel')
  expect(claudeResultOutcome(applyClaudeNativeTurnFault(message))).toBe('cancellation')
})

it('clones a successful root result into the canonical Claude cancellation shape', () => {
  const message = successResult()
  const faulted = applyClaudeNativeTurnFault(message, 'cancel')
  expect(faulted).not.toBe(message)
  expect(message).toMatchObject({
    is_error: false,
    terminal_reason: 'completed',
    result: 'Provider answer'
  })
  expect(faulted).toMatchObject({
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    terminal_reason: 'aborted_streaming',
    result: 'FAULT_DRILL: native cancellation',
    duration_ms: 125
  })
  expect(claudeResultOutcome(faulted)).toBe('cancellation')
  expect(claudeTurnEndForResult(faulted, 500)).toEqual({
    state: 'interrupted',
    outcome: 'cancellation',
    completedAt: 500,
    durationMs: 125
  })
})

it('clones a successful root result into the canonical Claude failure shape', () => {
  const message = successResult()
  const faulted = applyClaudeNativeTurnFault(message, 'fail')
  expect(faulted).not.toBe(message)
  expect(faulted).toMatchObject({
    type: 'result',
    subtype: 'error_during_execution',
    is_error: true,
    terminal_reason: null,
    result: 'FAULT_DRILL: native failure'
  })
  expect(claudeResultOutcome(faulted)).toBe('failure')
  expect(claudeTurnEndForResult(faulted, 500)).toEqual({
    state: 'completed',
    outcome: 'failure',
    completedAt: 500,
    durationMs: 125
  })
})

it.each([
  ['a child result', successResult({ parent_tool_use_id: 'tool-1' })],
  [
    'an already failed result',
    successResult({
      subtype: 'error_during_execution',
      is_error: true,
      result: 'real provider failure'
    })
  ],
  ['an already aborted result', successResult({ terminal_reason: 'aborted_tools' })],
  ['a non-result frame', { type: 'assistant', message: { role: 'assistant' } }]
] as const)('leaves %s unchanged for both fault modes', (_label, message) => {
  for (const mode of ['cancel', 'fail'] as const) {
    expect(applyClaudeNativeTurnFault(message, mode)).toBe(message)
  }
})
