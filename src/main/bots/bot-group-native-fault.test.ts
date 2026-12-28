import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  agentJournalItemKey,
  agentJournalSubmissionKey
} from '../../shared/agent-session/journal/agent-session-journal-item-key'
import {
  AGENT_JOURNAL_THREAD_SCOPE,
  type AgentJournalTurnLifecycleState
} from '../../shared/agent-session/journal/agent-session-journal-types'
import type {
  AgentJournalTurnOutcome,
  AgentTurnOutcome
} from '../../shared/agent-status/lifecycle/agent-turn-outcome'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  HOST_TEST_NOW,
  HOST_TEST_THREAD
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  type QueuedMessageTestRig
} from '../native-chat/agent-session-wire/host/testing/structured-agent-session-queued-message-rig.test-fixture'
import { noteBotGroupMemberReply, resumeBotGroupReplies } from './groups/bot-group-latest'
import { room } from './groups/bot-group-recovery.test-fixture'
import { runtimeBotGroups } from './groups/bot-group-runtime'
import { reserveGroupTurns } from './groups/bot-group-turn-reservation'

const GROUP_ID = 'release'
const SESSION = 'bot-group-member-release'
const originalContext = process.env.ORCA_TEAM_CONTEXT_V1
const originalFault = process.env.ORCA_TEAM_NATIVE_FAULT
let rig: QueuedMessageTestRig | undefined
let db: OrchestrationDb | undefined

beforeEach(() => {
  process.env.ORCA_TEAM_CONTEXT_V1 = '1'
  delete process.env.ORCA_TEAM_NATIVE_FAULT
})

afterEach(async () => {
  setStructuredAgentSessionHost(null)
  await rig?.dispose()
  rig = undefined
  db?.close()
  db = undefined
  if (originalContext === undefined) {
    delete process.env.ORCA_TEAM_CONTEXT_V1
  } else {
    process.env.ORCA_TEAM_CONTEXT_V1 = originalContext
  }
  if (originalFault === undefined) {
    delete process.env.ORCA_TEAM_NATIVE_FAULT
  } else {
    process.env.ORCA_TEAM_NATIVE_FAULT = originalFault
  }
})

async function reserveTrigger(
  groups: ReturnType<typeof runtimeBotGroups>,
  operationId: string,
  messageId: string,
  text: string
) {
  const reserved = await reserveGroupTurns(
    groups,
    groups.store.get(GROUP_ID)!,
    undefined,
    groups.runtime.bots.list(),
    ['scout'],
    () => operationId
  )
  expect(reserved.turns).toHaveLength(1)
  const message = groups.store.append(
    {
      id: messageId,
      groupId: GROUP_ID,
      author: { kind: 'owner' },
      text,
      createdAt: 2,
      turns: reserved.turns
    },
    reserved.contexts
  )
  return { message, context: reserved.contexts.get(operationId)! }
}

async function startWorld() {
  db = new OrchestrationDb(':memory:')
  const database = db
  const runtime = {
    bots: {
      enabled: () => true,
      assertEnabled: () => {},
      list: () => [{ id: 'scout', name: 'Scout', avatar: null, agent: 'claude' }]
    },
    getOrchestrationDb: () => database,
    getExistingOrchestrationDbForReceipts: () => database,
    notifyBotGroupsChanged: () => {},
    ensureStructuredAgentSessionHost: async () => {}
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: native group settlement reads only these runtime ports.
  const service = runtime as unknown as OrcaRuntimeService
  const groups = runtimeBotGroups(service)
  groups.store.put({
    ...room(),
    folderWorkspaceId: 'folder:release',
    members: [{ botId: 'scout', sessionId: SESSION }]
  })
  groups.store.append({
    id: 'seed',
    groupId: GROUP_ID,
    author: { kind: 'owner' },
    text: 'UNREAD_SEED',
    createdAt: 1,
    turns: []
  })
  rig = await createQueuedMessageTestRig({
    sessionId: SESSION,
    agent: 'claude',
    restartable: true,
    linksOnOpen: true,
    attach: { providerHandle: undefined }
  })
  setStructuredAgentSessionHost(rig.host)
  return { database, groups, runtime: service }
}

async function readNativeTurn(turnId: string) {
  const reads = await rig!.host.journalReads(SESSION)
  const { snapshot } = await reads.operationWindow({
    turnIds: [turnId],
    withoutToolOutput: true
  })
  const row = snapshot.items.find(
    (item) => item.body.kind === 'turn' && item.body.turnId === turnId
  )
  expect(row?.body.kind).toBe('turn')
  if (row?.body.kind !== 'turn') {
    throw new Error('native turn row missing')
  }
  return row.body
}

async function openNativeTurn(sendId: string, turnId: string) {
  await rig!.settleAccepted(sendId, `${turnId}-input`)
  rig!.providerEvents().appendItem(
    { provider: 'claude', sessionId: HOST_TEST_THREAD, uuid: `${turnId}-open` },
    {
      kind: 'turn',
      turnId,
      state: 'running',
      userItemId: agentJournalSubmissionKey(sendId),
      startedAt: HOST_TEST_NOW
    },
    { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
  )
  await rig!.host.flushStreamedEvents(SESSION)
  expect(await readNativeTurn(turnId)).toMatchObject({ state: 'running' })
}

async function finishNativeTurn(
  sendId: string,
  turnId: string,
  end: {
    state: AgentJournalTurnLifecycleState
    outcome?: AgentJournalTurnOutcome
    reply?: string
  }
) {
  const events = rig!.providerEvents()
  if (end.reply !== undefined) {
    events.appendItem(
      { provider: 'claude', sessionId: HOST_TEST_THREAD, uuid: `${turnId}-reply` },
      { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text: end.reply }] },
      {
        turnScope: {
          kind: 'turn',
          turnItemId: agentJournalItemKey({
            provider: 'claude',
            sessionId: HOST_TEST_THREAD,
            uuid: `${turnId}-open`
          })
        }
      }
    )
  }
  events.appendItem(
    { provider: 'claude', sessionId: HOST_TEST_THREAD, uuid: `${turnId}-open` },
    {
      kind: 'turn',
      turnId,
      state: end.state,
      ...(end.outcome === undefined ? {} : { outcome: end.outcome }),
      userItemId: agentJournalSubmissionKey(sendId),
      startedAt: HOST_TEST_NOW,
      completedAt: HOST_TEST_NOW + 1
    },
    { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
  )
  events.publish()
  await rig!.host.flushStreamedEvents(SESSION)
  expect(await readNativeTurn(turnId)).toMatchObject({
    state: end.state,
    ...(end.outcome === undefined ? {} : { outcome: end.outcome })
  })
}

function expectUnacknowledged(
  database: OrchestrationDb,
  groups: ReturnType<typeof runtimeBotGroups>,
  operationId: string,
  messageId: string,
  expectedOutcome: AgentTurnOutcome | undefined,
  expectedState: 'prepared' | 'failed' | 'abandoned'
) {
  expect(database.getTeamMemberBatch(operationId)).toMatchObject({ state: expectedState })
  expect(database.getTeamMemberCursor(GROUP_ID, SESSION)?.ackedSeq).toBe(0)
  expect(groups.store.pendingReplyIntents(0)).toEqual([])
  const turn = groups.store.message(messageId)?.turns[0]
  expect(turn).toMatchObject({ reply: null })
  expect(turn?.outcome).toBe(expectedOutcome)
}

it('abandons the frozen batch without moving the cursor when an active native turn is cancelled', async () => {
  const { database, groups, runtime } = await startWorld()
  const sendId = await rig!.workingSend({ internal: true, personsMessage: true })
  const { message } = await reserveTrigger(groups, sendId, 'trigger-cancel', 'FIRST_TRIGGER')
  expect(database.getTeamMemberBatch(sendId)?.state).toBe('prepared')
  await openNativeTurn(sendId, 'turn-cancel')
  await finishNativeTurn(sendId, 'turn-cancel', { state: 'interrupted', outcome: 'cancellation' })
  await noteBotGroupMemberReply(runtime, SESSION, 'turn-cancel')
  expectUnacknowledged(database, groups, sendId, message.id, 'cancellation', 'abandoned')
})

it('fails the first batch on a real failed turn and completes a new operation from the same unread', async () => {
  const { database, groups, runtime } = await startWorld()
  const sendId = await rig!.workingSend({ internal: true, personsMessage: true })
  const { message } = await reserveTrigger(groups, sendId, 'trigger-fail', 'FIRST_TRIGGER')
  const firstBatch = database.getTeamMemberBatch(sendId)!
  expect(firstBatch.contextText).toContain('UNREAD_SEED')
  await openNativeTurn(sendId, 'turn-fail')
  await finishNativeTurn(sendId, 'turn-fail', { state: 'completed', outcome: 'failure' })
  await noteBotGroupMemberReply(runtime, SESSION, 'turn-fail')
  expectUnacknowledged(database, groups, sendId, message.id, 'failure', 'failed')
  const failedBatch = database.getTeamMemberBatch(sendId)!
  expect(failedBatch).toMatchObject({ state: 'failed' })

  const retrySendId = await rig!.workingSend({ internal: true, personsMessage: true })
  await openNativeTurn(retrySendId, 'turn-retry')
  const retry = await reserveTrigger(groups, retrySendId, 'trigger-retry', 'SECOND_TRIGGER')
  expect(database.getTeamMemberBatch(retrySendId)).toMatchObject({
    state: 'prepared',
    fromSeq: firstBatch.fromSeq
  })
  expect(database.getTeamMemberBatch(retrySendId)?.throughSeq).toBeGreaterThan(
    firstBatch.throughSeq
  )
  expect(retry.context).toContain('UNREAD_SEED')
  expect(retry.context).toContain('FIRST_TRIGGER')
  expect(database.getTeamMemberBatch(sendId)).toEqual(failedBatch)
  await finishNativeTurn(retrySendId, 'turn-retry', {
    state: 'completed',
    outcome: 'success',
    reply: 'Recovered after native failure'
  })
  await noteBotGroupMemberReply(runtime, SESSION, 'turn-retry')
  expect(database.getTeamMemberBatch(retrySendId)?.state).toBe('completed')
  expect(database.getTeamMemberBatch(sendId)).toEqual(failedBatch)
  const triggerSeq = database.teamEventSeqForSource('message', `message:${retry.message.id}:posted`)
  expect(triggerSeq).not.toBeNull()
  expect(database.getTeamMemberCursor(GROUP_ID, SESSION)?.ackedSeq).toBe(triggerSeq)
  expect(groups.store.message(retry.message.id)?.turns[0]).toMatchObject({
    reply: 'Recovered after native failure',
    outcome: 'success'
  })
  expect(groups.store.pendingReplyIntents(0)).toEqual([])
})

it('acknowledges a quiet canonical success without publishing a reply', async () => {
  const { database, groups, runtime } = await startWorld()
  const sendId = await rig!.workingSend({ internal: true, personsMessage: true })
  const { message } = await reserveTrigger(groups, sendId, 'trigger-quiet', 'FIRST_TRIGGER')
  await openNativeTurn(sendId, 'turn-quiet')
  await finishNativeTurn(sendId, 'turn-quiet', {
    state: 'completed',
    outcome: 'success',
    reply: 'NO_REPLY'
  })
  await noteBotGroupMemberReply(runtime, SESSION, 'turn-quiet')
  expect(database.getTeamMemberBatch(sendId)?.state).toBe('completed')
  const triggerSeq = database.teamEventSeqForSource('message', `message:${message.id}:posted`)
  expect(database.getTeamMemberCursor(GROUP_ID, SESSION)?.ackedSeq).toBe(triggerSeq)
  expect(groups.store.message(message.id)?.turns[0]).toMatchObject({
    reply: null,
    outcome: 'success'
  })
})

it('keeps the batch prepared when completion is withheld and converges on recovery', async () => {
  const { database, groups, runtime } = await startWorld()
  const sendId = await rig!.workingSend({ internal: true, personsMessage: true })
  const { message } = await reserveTrigger(groups, sendId, 'trigger-withhold', 'FIRST_TRIGGER')
  await openNativeTurn(sendId, 'turn-withhold')
  await finishNativeTurn(sendId, 'turn-withhold', {
    state: 'completed',
    outcome: 'success',
    reply: 'Recovered after withheld settlement'
  })
  process.env.ORCA_TEAM_NATIVE_FAULT = 'withhold-completion'
  await expect(noteBotGroupMemberReply(runtime, SESSION, 'turn-withhold')).rejects.toThrow(
    'FAULT_DRILL: native completion withheld before settlement'
  )
  expect(database.getTeamMemberBatch(sendId)).toMatchObject({ state: 'prepared' })
  expect(database.getTeamMemberCursor(GROUP_ID, SESSION)?.ackedSeq).toBe(0)
  expect(groups.store.message(message.id)?.turns[0]?.reply).toBeUndefined()
  expect(groups.store.pendingReplyIntents(0)).toMatchObject([{ turnId: 'turn-withhold' }])
  delete process.env.ORCA_TEAM_NATIVE_FAULT
  await resumeBotGroupReplies(groups, () => true, false)
  expect(database.getTeamMemberBatch(sendId)?.state).toBe('completed')
  const triggerSeq = database.teamEventSeqForSource('message', `message:${message.id}:posted`)
  expect(database.getTeamMemberCursor(GROUP_ID, SESSION)?.ackedSeq).toBe(triggerSeq)
  expect(groups.store.message(message.id)?.turns[0]).toMatchObject({
    reply: 'Recovered after withheld settlement',
    outcome: 'success'
  })
  expect(groups.store.pendingReplyIntents(0)).toEqual([])
})

it('keeps a durable reply when the batch ack fails and a new operation covers the unread again', async () => {
  const { database, groups, runtime } = await startWorld()
  const sendId = await rig!.workingSend({ internal: true, personsMessage: true })
  const { message } = await reserveTrigger(groups, sendId, 'trigger-ack-fail', 'FIRST_TRIGGER')
  const firstBatch = database.getTeamMemberBatch(sendId)!
  await openNativeTurn(sendId, 'turn-ack-fail')
  await finishNativeTurn(sendId, 'turn-ack-fail', {
    state: 'completed',
    outcome: 'success',
    reply: 'FIRST_DURABLE_REPLY'
  })
  const ack = vi.spyOn(database, 'acknowledgeCompletedTeamBatch').mockImplementationOnce(() => {
    throw new Error('temporary ack storage failure')
  })
  await noteBotGroupMemberReply(runtime, SESSION, 'turn-ack-fail')
  ack.mockRestore()
  expect(database.getTeamMemberBatch(sendId)).toEqual(firstBatch)
  expect(database.getTeamMemberCursor(GROUP_ID, SESSION)?.ackedSeq).toBe(0)
  expect(groups.store.pendingReplyIntents(0)).toEqual([])
  expect(groups.store.message(message.id)?.turns[0]).toMatchObject({
    reply: 'FIRST_DURABLE_REPLY',
    outcome: 'success'
  })
  const ownReplySeq = database.teamEventSeqForSource('turn', `turn:${sendId}:completed`)
  expect(ownReplySeq).not.toBeNull()
  const retrySendId = await rig!.workingSend({ internal: true, personsMessage: true })
  await openNativeTurn(retrySendId, 'turn-after-ack-fail')
  const retry = await reserveTrigger(
    groups,
    retrySendId,
    'trigger-after-ack-fail',
    'SECOND_TRIGGER'
  )
  expect(database.getTeamMemberBatch(retrySendId)).toMatchObject({
    state: 'prepared',
    fromSeq: 1,
    throughSeq: ownReplySeq
  })
  expect(retry.context).toContain('UNREAD_SEED')
  expect(retry.context).toContain('FIRST_TRIGGER')
  expect(retry.context).not.toContain('FIRST_DURABLE_REPLY')
  await finishNativeTurn(retrySendId, 'turn-after-ack-fail', {
    state: 'completed',
    outcome: 'success',
    reply: 'SECOND_REPLY_AFTER_ACK_FAILURE'
  })
  await noteBotGroupMemberReply(runtime, SESSION, 'turn-after-ack-fail')
  expect(database.getTeamMemberBatch(retrySendId)?.state).toBe('completed')
  const triggerSeq = database.teamEventSeqForSource('message', `message:${retry.message.id}:posted`)
  expect(database.getTeamMemberCursor(GROUP_ID, SESSION)?.ackedSeq).toBe(triggerSeq)
  expect(groups.store.message(retry.message.id)?.turns[0]).toMatchObject({
    reply: 'SECOND_REPLY_AFTER_ACK_FAILURE',
    outcome: 'success'
  })
})

it('keeps the trigger unread when only its ack fails after the batch was consumed', async () => {
  const { database, groups, runtime } = await startWorld()
  const sendId = await rig!.workingSend({ internal: true, personsMessage: true })
  const { message } = await reserveTrigger(groups, sendId, 'trigger-separate', 'FIRST_TRIGGER')
  const firstBatch = database.getTeamMemberBatch(sendId)!
  await openNativeTurn(sendId, 'turn-separate')
  await finishNativeTurn(sendId, 'turn-separate', {
    state: 'completed',
    outcome: 'success',
    reply: 'FIRST_REPLY_BEFORE_TRIGGER_ACK_FAILURE'
  })
  const ackTrigger = vi
    .spyOn(database, 'acknowledgeDeliveredTeamTrigger')
    .mockImplementationOnce(() => {
      throw new Error('temporary trigger ack failure')
    })
  await noteBotGroupMemberReply(runtime, SESSION, 'turn-separate')
  ackTrigger.mockRestore()
  expect(database.getTeamMemberBatch(sendId)?.state).toBe('completed')
  expect(database.getTeamMemberCursor(GROUP_ID, SESSION)?.ackedSeq).toBe(firstBatch.throughSeq)
  expect(groups.store.pendingReplyIntents(0)).toEqual([])
  expect(groups.store.message(message.id)?.turns[0]).toMatchObject({
    reply: 'FIRST_REPLY_BEFORE_TRIGGER_ACK_FAILURE',
    outcome: 'success'
  })
  const retrySendId = await rig!.workingSend({ internal: true, personsMessage: true })
  await openNativeTurn(retrySendId, 'turn-after-separate')
  const retry = await reserveTrigger(
    groups,
    retrySendId,
    'trigger-after-separate',
    'SECOND_TRIGGER'
  )
  expect(database.getTeamMemberBatch(retrySendId)).toMatchObject({
    fromSeq: firstBatch.throughSeq + 1
  })
  expect(retry.context).not.toContain('UNREAD_SEED')
  expect(retry.context).toContain('FIRST_TRIGGER')
  expect(retry.context).not.toContain('FIRST_REPLY_BEFORE_TRIGGER_ACK_FAILURE')
  await finishNativeTurn(retrySendId, 'turn-after-separate', {
    state: 'completed',
    outcome: 'success',
    reply: 'SECOND_REPLY_AFTER_SEPARATE_ACK_FAILURE'
  })
  await noteBotGroupMemberReply(runtime, SESSION, 'turn-after-separate')
  expect(database.getTeamMemberBatch(retrySendId)?.state).toBe('completed')
  const triggerSeq = database.teamEventSeqForSource('message', `message:${retry.message.id}:posted`)
  expect(database.getTeamMemberCursor(GROUP_ID, SESSION)?.ackedSeq).toBe(triggerSeq)
  expect(groups.store.message(retry.message.id)?.turns[0]).toMatchObject({
    reply: 'SECOND_REPLY_AFTER_SEPARATE_ACK_FAILURE',
    outcome: 'success'
  })
})

const nonSuccessTerminals: {
  label: string
  state: AgentJournalTurnLifecycleState
  outcome?: AgentJournalTurnOutcome
  savedOutcome?: AgentTurnOutcome
  expectedState: 'prepared' | 'abandoned'
}[] = [
  {
    label: 'an interrupted native row without an explicit outcome',
    state: 'interrupted',
    savedOutcome: 'interruption',
    expectedState: 'abandoned'
  },
  {
    label: 'a provider-reported cancellation on a completed native row',
    state: 'completed',
    outcome: 'cancellation',
    expectedState: 'abandoned'
  },
  {
    label: 'a superseded native turn',
    state: 'completed',
    outcome: 'superseded',
    expectedState: 'abandoned'
  },
  {
    label: 'a completed native row without a verdict',
    state: 'completed',
    expectedState: 'prepared'
  }
]

it.each(nonSuccessTerminals)(
  'does not acknowledge $label',
  async ({ state, outcome, savedOutcome, expectedState }) => {
    const { database, groups, runtime } = await startWorld()
    const sendId = await rig!.workingSend({ internal: true, personsMessage: true })
    const { message } = await reserveTrigger(groups, sendId, 'trigger-non-success', 'FIRST_TRIGGER')
    await openNativeTurn(sendId, 'turn-non-success')
    await finishNativeTurn(sendId, 'turn-non-success', { state, outcome })
    await noteBotGroupMemberReply(runtime, SESSION, 'turn-non-success')
    expectUnacknowledged(
      database,
      groups,
      sendId,
      message.id,
      savedOutcome ?? outcome,
      expectedState
    )
  }
)
