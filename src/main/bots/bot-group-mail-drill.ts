import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { orchestrationMailFixture } from '../../shared/agent-session/orchestration-mail.test-fixture'
import { ORCA_SESSION_ADDRESS_PREFIX } from '../../shared/agent-session/identity/orca-session-address-prefix'
import { botGroupRoomMembers } from '../../shared/bots/groups/bot-group'
import { mintAgentSessionOperationId } from '../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { createStructuredMailboxPointerHost } from '../runtime/orchestration/mailbox/structured-pointer/structured-mailbox-pointer-host'
import { settleStructuredMailAttempt } from '../runtime/orchestration/mailbox/structured-mail/structured-mail-custody'
import type { StructuredMailSendRow } from '../runtime/orchestration/db/messages/structured-mail-send-store'
import { botMailOwner, type BotGroupRuntime } from './groups/bot-group-runtime'

/** Test-build only. Never active unless ORCA_TEAM_MAIL_DRILL=deliver. */
export async function deliverTeamMailDrill(
  groups: BotGroupRuntime,
  input: { groupId: string; botId: string; text: string }
) {
  if (process.env.NODE_ENV !== 'test' || process.env.ORCA_TEAM_MAIL_DRILL !== 'deliver') {
    throw new Error('mail drill is disabled')
  }
  const group = groups.store.get(input.groupId)
  const listed = botGroupRoomMembers(group)
    .flat()
    .find((entry) => entry.botId === input.botId)
  const found = listed ? groups.store.memberOf(listed.sessionId) : null
  if (!found || found.group.id !== input.groupId || found.member.botId !== input.botId) {
    throw new Error('mail drill target is not a local member')
  }
  const { member, threadId } = found
  const bot = groups.runtime.bots.list().find((entry) => entry.id === input.botId)
  if (!bot) {
    throw new Error('mail drill target is not a local member')
  }
  if (member.paused === true || bot.paused) {
    throw new Error('mail drill target paused')
  }
  // Legal provenance: the incoming mail answers a request this member sent in a real owner room
  // request. bindPeerMail is the same durable link prepareGroupMailBinding writes in production.
  const rootMessage = groups.store
    .roomMessages(input.groupId, threadId, 40)
    .toReversed()
    .find(
      (message) =>
        message.author.kind === 'owner' &&
        message.sequence > (member.stoppedThroughSequence ?? 0) &&
        message.turns.some(
          (turn) => turn.sessionId === member.sessionId && turn.error === undefined
        )
    )
  const rootTurn = rootMessage?.turns.find(
    (turn) => turn.sessionId === member.sessionId && turn.error === undefined
  )
  if (!rootMessage || !rootTurn) {
    throw new Error('mail drill requires an active owner room request for this member')
  }
  const boundMailId = `drill-ask-${randomUUID()}`
  groups.store.bindPeerMail(boundMailId, rootTurn.operationId)
  const operationId = mintAgentSessionOperationId(Date.now())
  const mailbox = `${ORCA_SESSION_ADDRESS_PREFIX}${member.sessionId}`
  const mail = groups.db.messages.insertMessage({
    from: 'term_worker',
    to: mailbox,
    subject: 'Review complete',
    body: input.text,
    type: 'status',
    priority: 'normal',
    threadId: boundMailId,
    replyTo: boundMailId
  })
  const sample = orchestrationMailFixture({ body: input.text })
  // This drill exercises the native turn/reply, not the terminal CLI reply lane. The browser fixture's
  // `[Reply: orca orchestration reply ...]` hint would make the model search for an unavailable CLI
  // instead of answering in its group chat. Keep the envelope/ranges intact and omit only that hint.
  const textBlock = sample.blocks[0]
  if (textBlock?.type === 'text') {
    textBlock.text = textBlock.text.replace(/\n\[Reply:[^\n]*\n/, '\n')
  }
  // oxlint-disable-next-line typescript/consistent-assertions -- SAFETY: test-only synthetic mail notice backed by the inserted orchestration row.
  const from = sample.from as unknown as {
    orchestration: {
      mailbox: string
      messages: Record<string, unknown>[]
    }
  }
  // The native queue's owed check follows this mailbox and immutable message id.
  from.orchestration.mailbox = mailbox
  from.orchestration.messages = from.orchestration.messages.map((notice) => ({
    ...notice,
    messageId: mail.id,
    runId: mail.run_id,
    from: mail.from_handle
  }))
  const owner = botMailOwner(groups.runtime)
  const pointer = createStructuredMailboxPointerHost(owner)
  const expectedRuntimeFence = pointer.currentFence(member.sessionId)
  if (expectedRuntimeFence === null) {
    throw new Error('mail drill session has no fence')
  }
  // Production's structured mail card reserves its send before native admission; that row is also what lets
  // the settlement lane observe acceptance and mark the real orchestration message read after delivery.
  const attempt: StructuredMailSendRow = {
    mailbox_handle: mailbox,
    message_id: mail.id,
    session_id: member.sessionId,
    operation_id: operationId,
    minted_at_ms: Date.now()
  }
  if (!groups.db.structuredMailSends.reserveStructuredMailSend(attempt, undefined, true, true)) {
    throw new Error('mail drill message is already reserved')
  }
  const settleAttempt = async (tries: number): Promise<void> => {
    for (let index = 0; index < tries; index += 1) {
      if (index > 0) {
        await sleep(500)
      }
      if (groups.db.isClosed) {
        return
      }
      const current = groups.db.structuredMailSends.getStructuredMailSend(mailbox, mail.id)
      if (!current) {
        return
      }
      const observation = await pointer.observeMail?.(current)
      if (!observation) {
        return
      }
      if (observation.state.kind === 'accepted') {
        settleStructuredMailAttempt(groups.db, current, observation, () => 'owed')
        return
      }
      if (['refused', 'rejected', 'withdrawn'].includes(observation.state.kind)) {
        return
      }
    }
  }
  let outcome
  try {
    outcome = await pointer.send({
      sessionId: member.sessionId,
      dispatchId: null,
      operationId,
      expectedRuntimeFence,
      // AgentJournalMessageItem only: the native durable journal uses a strict schema and rejects the
      // browser-only `id`, `source` and `timestamp` keys of the NativeChatMessage fixture as a newer row.
      body: { kind: 'message', role: sample.role, blocks: sample.blocks, from } as never,
      stillOwed: () => true
    })
  } catch (error) {
    groups.db.structuredMailSends.releaseStructuredMailSend(attempt)
    throw error
  }
  if (outcome.kind === 'queued') {
    // Queued cards are accepted later; settle through the same custody rule once native accepts the body.
    void settleAttempt(120).catch(() => undefined)
  } else if (outcome.kind === 'sent') {
    await settleAttempt(1).catch(() => undefined)
  } else {
    groups.db.structuredMailSends.releaseStructuredMailSend(attempt)
  }
  return {
    operationId,
    mailId: mail.id,
    mailbox,
    boundMailId,
    rootRequestId: rootMessage.id,
    rootSequence: rootMessage.sequence,
    rootOperationId: rootTurn.operationId,
    outcome
  }
}
