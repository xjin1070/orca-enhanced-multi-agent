import type { BotGroupRuntime } from './groups/bot-group-runtime'

/** Test-build only: hold a native completion before any group reply/cursor write. */
export function withholdNativeCompletion(ended: { completed: boolean } | null): void {
  if (
    process.env.NODE_ENV === 'test' &&
    ended?.completed &&
    process.env.ORCA_TEAM_NATIVE_FAULT === 'withhold-completion'
  ) {
    throw new Error('FAULT_DRILL: native completion withheld before settlement')
  }
}

/** Only an explicitly successful native turn consumed its frozen team-context batch. */
export function acknowledgeNativeTeamContext(
  groups: BotGroupRuntime,
  input: { groupId: string; memberId: string; operationId: string; messageId: string }
): void {
  try {
    const db = groups.runtime.getExistingOrchestrationDbForReceipts()
    if (!db) {
      return
    }
    db.acknowledgeCompletedTeamBatch({
      groupId: input.groupId,
      memberId: input.memberId,
      operationId: input.operationId,
      now: Date.now()
    })
    // Trigger was delivered as the turn's own post outside frozen history. Account for its event
    // only when no other visible room event would be skipped; global seq gaps from other groups
    // and this bot's own events must not force the same trigger to repeat on every later wake.
    const triggerSourceKey = `message:${input.messageId}:posted`
    const triggerSeq = db.teamEventSeqForSource('message', triggerSourceKey)
    db.acknowledgeDeliveredTeamTrigger({
      groupId: input.groupId,
      memberId: input.memberId,
      operationId: input.operationId,
      triggerSeq,
      triggerSourceKey,
      now: Date.now()
    })
  } catch (error) {
    // Reply is already durable. Keep the old cursor; the next wake safely receives the range again.
    console.warn('[bot-groups] could not acknowledge consumed team context', error)
  }
}
