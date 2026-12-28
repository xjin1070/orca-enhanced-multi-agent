import {
  nativeResultFault,
  type NativeResultFault
} from '../../../native-chat/agent-session-wire/providers/native-turn-result-fault'
import { claudeResultOutcome } from './claude-result-outcome'
import { isRootClaudeFrame } from './claude-turn-opening'

/** Clone a root success result into the provider's own error/cancel shape before Orca maps it. */
export function applyClaudeNativeTurnFault(
  message: Record<string, unknown>,
  mode: NativeResultFault | null = process.env.NODE_ENV === 'test' ? nativeResultFault() : null
): Record<string, unknown> {
  if (mode === null || message.type !== 'result' || !isRootClaudeFrame(message)) {
    return message
  }
  if (claudeResultOutcome(message) !== 'success') {
    return message
  }
  const faulted = {
    ...message,
    subtype: 'error_during_execution',
    is_error: true,
    result: mode === 'cancel' ? 'FAULT_DRILL: native cancellation' : 'FAULT_DRILL: native failure'
  }
  return mode === 'cancel'
    ? { ...faulted, terminal_reason: 'aborted_streaming' }
    : { ...faulted, terminal_reason: null }
}
