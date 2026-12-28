import {
  readCodexThreadId,
  readCodexTurnId,
  readCodexTurnStatus
} from '../../app-server/codex-structured-thread-facts'
import {
  nativeResultFault,
  type NativeResultFault
} from '../../../native-chat/agent-session-wire/providers/native-turn-result-fault'
import type { CodexStructuredSessionEvent } from '../session-lifecycle/codex-structured-session-state'

const FAULT_FAILURE = { message: 'FAULT_DRILL: native failure' }

/** Clone a root successful turn/completed into the provider's own interrupted or failed frame. */
export function applyCodexNativeTurnFault(
  session: { threadId: string },
  event: CodexStructuredSessionEvent,
  mode: NativeResultFault | null = process.env.NODE_ENV === 'test' ? nativeResultFault() : null
): CodexStructuredSessionEvent {
  if (mode === null || event.type !== 'notification' || event.method !== 'turn/completed') {
    return event
  }
  if (
    event.threadId !== session.threadId ||
    (readCodexThreadId(event.params) ?? event.threadId) !== session.threadId ||
    readCodexTurnStatus(event.params) !== 'completed' ||
    readCodexTurnId(event.params) === null
  ) {
    return event
  }
  const payload = event.params as Record<string, unknown>
  const turn = payload.turn
  if (typeof turn !== 'object' || turn === null || Array.isArray(turn)) {
    return event
  }
  const fields = turn as Record<string, unknown>
  if (mode === 'cancel') {
    const { error: _error, ...rest } = fields
    return { ...event, params: { ...payload, turn: { ...rest, status: 'interrupted' } } }
  }
  return {
    ...event,
    params: { ...payload, turn: { ...fields, status: 'failed', error: FAULT_FAILURE } }
  }
}
