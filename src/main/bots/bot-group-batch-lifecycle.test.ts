import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import type { BotGroup } from '../../shared/bots/groups/bot-group'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runtimeBotGroups } from './groups/bot-group-runtime'
import { setBotGroupMemberPaused } from './bot-group-member-pause'
import { settleWithdrawnGroupTurns } from './groups/bot-group-stopped-turn'

type QueuedCard = { state: string; messageId: string; body: { command?: string } }
type NativeState = {
  cancelCalls: unknown[][]
  cancelError: Error | undefined
  cancelValue: { cancelled: boolean }
  cards: Map<string, QueuedCard[]>
  returned: string[][]
  withdrawn: string[][]
}
const native = vi.hoisted(() => {
  const state: NativeState = {
    cancelCalls: [],
    cancelError: undefined,
    cancelValue: { cancelled: true },
    cards: new Map<string, QueuedCard[]>(),
    returned: [],
    withdrawn: []
  }
  return {
    state,
    host: {
      mutations: {
        cancel: async (...args: unknown[]) => {
          state.cancelCalls.push(args)
          if (state.cancelError) throw state.cancelError
          return { ok: true, value: state.cancelValue }
        }
      },
      deps: { store: { requireWritableRecord: () => ({ lease: { runtimeFence: 1 } }) } },
      conversation: async (sessionId: string) => ({
        journal: {
          queuedMessages: {
            list: async () => state.cards.get(sessionId) ?? [],
            returnStopped: async (ids: string[]) => {
              state.returned.push(ids)
            },
            withdraw: async (ids: string[]) => {
              state.withdrawn.push(ids)
            }
          }
        }
      })
    }
  }
})

vi.mock('./hosts/bot-structured-host', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  requireStructuredHost: async () => native.host
}))

type Groups = ReturnType<typeof runtimeBotGroups>
type Member = BotGroup['members'][number]

beforeEach(() => {
  native.state.cancelCalls.length = 0
  native.state.cancelError = undefined
  native.state.cancelValue.cancelled = true
  native.state.cards.clear()
  native.state.returned.length = 0
  native.state.withdrawn.length = 0
})

function world() {
  const db = new OrchestrationDb(':memory:')
  onTestFinished(() => db.close())
  const runtime = {
    bots: {
      enabled: () => true,
      assertEnabled: () => {},
      list: () => [
        { id: 'scout', name: 'Scout', avatar: null, agent: 'claude' },
        { id: 'other', name: 'Other', avatar: null, agent: 'claude' }
      ]
    },
    getOrchestrationDb: () => db,
    getExistingOrchestrationDbForReceipts: () => db,
    notifyBotGroupsChanged: () => {}
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these lifecycle paths only use the supplied room, database and bot list ports.
  const groups = runtimeBotGroups(runtime as unknown as OrcaRuntimeService)
  return { db, groups }
}

function makeGroup(
  id: string,
  members: Member[],
  threads?: NonNullable<BotGroup['threads']>
): BotGroup {
  return {
    id,
    name: id,
    hostId: 'local',
    revision: 1,
    folder: id,
    folderWorkspaceId: `folder-${id}`,
    createdAt: 0,
    members,
    replyMode: { kind: 'all' },
    ...(threads ? { threads } : {})
  }
}

function appendTurn(
  groups: Groups,
  groupId: string,
  member: Member,
  operationId: string,
  threadId?: string
) {
  return groups.store.append({
    id: `message-${operationId}`,
    groupId,
    ...(threadId ? { threadId } : {}),
    author: { kind: 'owner' },
    text: `Check ${operationId}`,
    createdAt: 1,
    turns: [
      {
        ...member,
        botName: member.botId === 'scout' ? 'Scout' : 'Other',
        avatar: null,
        agent: 'claude' as const,
        operationId
      }
    ]
  })
}

function freeze(
  db: OrchestrationDb,
  operationId: string,
  groupId: string,
  memberId: string,
  now: number
) {
  return db.freezeTeamMemberBatch({
    operationId,
    groupId,
    memberId,
    fromSeq: 1,
    throughSeq: 0,
    summaryThroughSeq: 0,
    contextText: `ctx:${operationId}`,
    now
  })
}

it('stop abandons only stopped seats outstanding batches and exactly their returned or withdrawn cards', async () => {
  const { db, groups } = world()
  const scoutA: Member = { botId: 'scout', sessionId: 'bot-group-member-g1-scout' }
  const otherB: Member = { botId: 'other', sessionId: 'bot-group-member-g1-other' }
  const scoutG2: Member = { botId: 'scout', sessionId: 'bot-group-member-g2-scout' }
  groups.store.put(makeGroup('g1', [scoutA, otherB]))
  groups.store.put(makeGroup('g2', [scoutG2]))
  for (const operationId of [
    'op-a-running',
    'op-a-admitted',
    'op-a-done',
    'op-a-failed',
    'op-a-queued-post',
    'op-a-queued-command'
  ]) {
    appendTurn(groups, 'g1', scoutA, operationId)
  }
  appendTurn(groups, 'g1', otherB, 'op-b-ready')
  for (const [groupId, memberId, botId] of [
    ['g1', scoutA.sessionId, 'scout'],
    ['g1', otherB.sessionId, 'other'],
    ['g2', scoutG2.sessionId, 'scout']
  ] as const) {
    db.ensureTeamMemberCursor({ groupId, memberId, botId, roomId: '', now: 1 })
  }
  freeze(db, 'op-a-running', 'g1', scoutA.sessionId, 2)
  freeze(db, 'op-a-admitted', 'g1', scoutA.sessionId, 3)
  db.setTeamMemberBatchState('op-a-admitted', 'admitted', 4)
  freeze(db, 'op-a-done', 'g1', scoutA.sessionId, 5)
  db.setTeamMemberBatchState('op-a-done', 'admitted', 6)
  db.setTeamMemberBatchState('op-a-done', 'completed', 7)
  freeze(db, 'op-a-failed', 'g1', scoutA.sessionId, 8)
  db.terminateUnconsumedTeamMemberBatch({
    operationId: 'op-a-failed',
    groupId: 'g1',
    memberId: scoutA.sessionId,
    state: 'failed',
    now: 9
  })
  freeze(db, 'op-a-queued-post', 'g1', scoutA.sessionId, 10)
  freeze(db, 'op-a-queued-command', 'g1', scoutA.sessionId, 11)
  freeze(db, 'op-b-ready', 'g1', otherB.sessionId, 12)
  freeze(db, 'op-g2-ready', 'g2', scoutG2.sessionId, 13)
  native.state.cards.set(scoutA.sessionId, [
    { state: 'waiting', messageId: 'op-a-queued-post', body: {} },
    { state: 'waiting', messageId: 'op-a-queued-command', body: { command: '/status' } },
    { state: 'dispatched', messageId: 'op-a-running', body: {} }
  ])
  const abandon = vi.spyOn(db, 'abandonTeamMemberBatches')
  const results = await groups.stop('g1', 'scout')
  expect(results).toEqual([{ ok: true, value: { cancelled: true } }])
  expect(native.state.cancelCalls).toHaveLength(1)
  expect(native.state.cancelCalls[0]?.[1]).toMatchObject({
    envelope: { sessionId: scoutA.sessionId }
  })
  const saved = groups.store.get('g1')
  expect(saved.revision).toBe(2)
  expect(saved.members[0]?.stoppedThroughSequence).toBe(
    groups.store.roomMessages('g1', undefined, 1)[0]?.sequence
  )
  expect(saved.members[1]?.stoppedThroughSequence).toBeUndefined()
  for (const operationId of [
    'op-a-running',
    'op-a-admitted',
    'op-a-queued-post',
    'op-a-queued-command'
  ]) {
    expect(db.getTeamMemberBatch(operationId)).toMatchObject({ state: 'abandoned' })
  }
  expect(db.getTeamMemberBatch('op-a-done')?.state).toBe('completed')
  expect(db.getTeamMemberBatch('op-a-failed')?.state).toBe('failed')
  expect(db.getTeamMemberBatch('op-b-ready')?.state).toBe('prepared')
  expect(db.getTeamMemberBatch('op-g2-ready')?.state).toBe('prepared')
  expect(native.state.returned).toEqual([['op-a-queued-post']])
  expect(native.state.withdrawn).toEqual([['op-a-queued-command']])
  expect(abandon.mock.calls.map(([input]) => input)).toMatchObject([
    { groupId: 'g1', memberIds: [scoutA.sessionId] },
    {
      groupId: 'g1',
      memberIds: [scoutA.sessionId],
      operationIds: ['op-a-queued-post', 'op-a-queued-command']
    }
  ])
  expect(abandon.mock.calls[0]?.[0]).not.toHaveProperty('operationIds')
  for (const [groupId, memberId] of [
    ['g1', scoutA.sessionId],
    ['g1', otherB.sessionId],
    ['g2', scoutG2.sessionId]
  ] as const) {
    expect(db.getTeamMemberCursor(groupId, memberId)?.ackedSeq).toBe(0)
  }
})

it('keeps the stop abandonment durable when provider cancellation fails', async () => {
  const { db, groups } = world()
  const scout: Member = { botId: 'scout', sessionId: 'bot-group-member-fail-scout' }
  groups.store.put(makeGroup('fail', [scout]))
  appendTurn(groups, 'fail', scout, 'op-cancel-throws')
  db.ensureTeamMemberCursor({
    groupId: 'fail',
    memberId: scout.sessionId,
    botId: 'scout',
    roomId: '',
    now: 1
  })
  freeze(db, 'op-cancel-throws', 'fail', scout.sessionId, 2)
  native.state.cancelError = new Error('provider cancel transport closed')
  await expect(groups.stop('fail', 'scout')).rejects.toThrow('provider cancel transport closed')
  expect(db.getTeamMemberBatch('op-cancel-throws')?.state).toBe('abandoned')
  expect(db.getTeamMemberCursor('fail', scout.sessionId)?.ackedSeq).toBe(0)
  expect(groups.store.get('fail').members[0]?.stoppedThroughSequence).toBeTypeOf('number')
})

it('rolls back the stop fence and abandonment together when the batch update fails', async () => {
  const { db, groups } = world()
  const scout: Member = { botId: 'scout', sessionId: 'bot-group-member-stop-rollback-scout' }
  groups.store.put(makeGroup('stop-rollback', [scout]))
  appendTurn(groups, 'stop-rollback', scout, 'op-stop-rollback')
  db.ensureTeamMemberCursor({
    groupId: 'stop-rollback',
    memberId: scout.sessionId,
    botId: 'scout',
    roomId: '',
    now: 1
  })
  freeze(db, 'op-stop-rollback', 'stop-rollback', scout.sessionId, 2)
  const original = db.abandonTeamMemberBatches.bind(db)
  const abandon = vi.spyOn(db, 'abandonTeamMemberBatches').mockImplementationOnce(() => {
    throw new Error('stop batch update failed')
  })
  await expect(groups.stop('stop-rollback', 'scout')).rejects.toThrow('stop batch update failed')
  expect(groups.store.get('stop-rollback').revision).toBe(1)
  expect(groups.store.get('stop-rollback').members[0]?.stoppedThroughSequence).toBeUndefined()
  expect(db.getTeamMemberBatch('op-stop-rollback')?.state).toBe('prepared')
  expect(native.state.cancelCalls).toEqual([])
  abandon.mockImplementation((input) => original(input))
  expect(await groups.stop('stop-rollback', 'scout')).toEqual([
    { ok: true, value: { cancelled: true } }
  ])
  expect(groups.store.get('stop-rollback').members[0]?.stoppedThroughSequence).toBeTypeOf('number')
  expect(db.getTeamMemberBatch('op-stop-rollback')?.state).toBe('abandoned')
})

it('pause abandons only that bot in this group across rooms and a new operation re-covers unread', async () => {
  const { db, groups } = world()
  const scout: Member = { botId: 'scout', sessionId: 'bot-group-member-p-scout' }
  const other: Member = { botId: 'other', sessionId: 'bot-group-member-p-other' }
  const scoutThread: Member = { botId: 'scout', sessionId: 'bot-group-member-t-scout' }
  const otherThread: Member = { botId: 'other', sessionId: 'bot-group-member-t-other' }
  const scoutElsewhere: Member = { botId: 'scout', sessionId: 'bot-group-member-else-scout' }
  const before = makeGroup(
    'a',
    [scout, other],
    [{ id: 'thread-a', createdAt: 2, members: [scoutThread, otherThread] }]
  )
  groups.store.put(before)
  groups.store.put(makeGroup('b', [scoutElsewhere]))
  for (const [groupId, member, roomId] of [
    ['a', scout, ''],
    ['a', other, ''],
    ['a', scoutThread, 'thread-a'],
    ['a', otherThread, 'thread-a'],
    ['b', scoutElsewhere, '']
  ] as const) {
    db.ensureTeamMemberCursor({
      groupId,
      memberId: member.sessionId,
      botId: member.botId,
      roomId,
      now: 1
    })
  }
  const unread = db.appendTeamEvent({
    eventId: 'before-pause',
    groupId: 'a',
    roomId: null,
    kind: 'message.posted',
    actor: { kind: 'owner' },
    payload: { text: 'UNREAD_BEFORE_PAUSE' },
    sourceKind: 'message',
    sourceKey: 'pause:before',
    createdAt: 1
  })
  expect(db.getTeamMemberBatch('op-main-live')).toBeNull()
  expect(
    db.prepareTeamMemberBatch({
      operationId: 'op-main-live',
      groupId: 'a',
      memberId: scout.sessionId,
      now: 2
    })
  ).toMatchObject({ state: 'prepared', fromSeq: 1, throughSeq: unread.event.seq })
  freeze(db, 'op-thread-live', 'a', scoutThread.sessionId, 3)
  freeze(db, 'op-main-done', 'a', scout.sessionId, 4)
  db.setTeamMemberBatchState('op-main-done', 'admitted', 5)
  db.setTeamMemberBatchState('op-main-done', 'completed', 6)
  freeze(db, 'op-main-failed', 'a', scout.sessionId, 7)
  db.terminateUnconsumedTeamMemberBatch({
    operationId: 'op-main-failed',
    groupId: 'a',
    memberId: scout.sessionId,
    state: 'failed',
    now: 8
  })
  freeze(db, 'op-other-live', 'a', other.sessionId, 9)
  freeze(db, 'op-other-thread-live', 'a', otherThread.sessionId, 10)
  freeze(db, 'op-elsewhere-live', 'b', scoutElsewhere.sessionId, 11)
  const paused = await setBotGroupMemberPaused(groups, {
    groupId: 'a',
    botId: 'scout',
    paused: true
  })
  expect(paused.revision).toBe(2)
  expect(paused.members.find((member) => member.botId === 'scout')?.paused).toBe(true)
  expect(paused.members.find((member) => member.botId === 'other')?.paused).toBeUndefined()
  expect(paused.threads?.[0]?.members.find((member) => member.botId === 'scout')?.paused).toBe(true)
  expect(
    paused.threads?.[0]?.members.find((member) => member.botId === 'other')?.paused
  ).toBeUndefined()
  expect(groups.store.get('b').members[0]?.paused).toBeUndefined()
  expect(db.getTeamMemberBatch('op-main-live')?.state).toBe('abandoned')
  expect(db.getTeamMemberBatch('op-thread-live')?.state).toBe('abandoned')
  expect(db.getTeamMemberBatch('op-main-done')?.state).toBe('completed')
  expect(db.getTeamMemberBatch('op-main-failed')?.state).toBe('failed')
  expect(db.getTeamMemberBatch('op-other-live')?.state).toBe('prepared')
  expect(db.getTeamMemberBatch('op-other-thread-live')?.state).toBe('prepared')
  expect(db.getTeamMemberBatch('op-elsewhere-live')?.state).toBe('prepared')
  const after = db.appendTeamEvent({
    eventId: 'after-pause',
    groupId: 'a',
    roomId: null,
    kind: 'message.posted',
    actor: { kind: 'owner' },
    payload: { text: 'UNREAD_AFTER_PAUSE' },
    sourceKind: 'message',
    sourceKey: 'pause:after',
    createdAt: 2
  })
  expect(
    db.acknowledgeCompletedTeamBatch({
      groupId: 'a',
      memberId: scout.sessionId,
      operationId: 'op-main-live',
      now: 12
    })
  ).toBe(false)
  expect(db.getTeamMemberCursor('a', scout.sessionId)?.ackedSeq).toBe(0)
  await setBotGroupMemberPaused(groups, { groupId: 'a', botId: 'scout', paused: false })
  expect(db.getTeamMemberBatch('op-main-live')?.state).toBe('abandoned')
  const retry = db.prepareTeamMemberBatch({
    operationId: 'op-main-retry',
    groupId: 'a',
    memberId: scout.sessionId,
    now: 13
  })
  expect(retry).toMatchObject({ state: 'prepared', fromSeq: 1, throughSeq: after.event.seq })
  expect(retry.contextText).toContain('UNREAD_BEFORE_PAUSE')
  expect(retry.contextText).toContain('UNREAD_AFTER_PAUSE')
  expect(
    db.acknowledgeCompletedTeamBatch({
      groupId: 'a',
      memberId: scout.sessionId,
      operationId: 'op-main-retry',
      now: 14
    })
  ).toBe(true)
  expect(db.getTeamMemberCursor('a', scout.sessionId)?.ackedSeq).toBe(after.event.seq)
  expect(
    db.acknowledgeCompletedTeamBatch({
      groupId: 'a',
      memberId: scout.sessionId,
      operationId: 'op-main-live',
      now: 15
    })
  ).toBe(false)
  expect(db.getTeamMemberCursor('a', scout.sessionId)?.ackedSeq).toBe(after.event.seq)
  for (const [groupId, member] of [
    ['a', other],
    ['a', scoutThread],
    ['a', otherThread],
    ['b', scoutElsewhere]
  ] as const) {
    expect(db.getTeamMemberCursor(groupId, member.sessionId)?.ackedSeq).toBe(0)
  }
})

it('rolls back the pause flag and all batch abandonment together when the batch update fails', async () => {
  const { db, groups } = world()
  const scout: Member = { botId: 'scout', sessionId: 'bot-group-member-rollback-scout' }
  groups.store.put(makeGroup('rollback', [scout]))
  db.ensureTeamMemberCursor({
    groupId: 'rollback',
    memberId: scout.sessionId,
    botId: 'scout',
    roomId: '',
    now: 1
  })
  freeze(db, 'op-pause-rollback', 'rollback', scout.sessionId, 2)
  const original = db.abandonTeamMemberBatches.bind(db)
  const abandon = vi.spyOn(db, 'abandonTeamMemberBatches').mockImplementationOnce(() => {
    throw new Error('batch update failed')
  })
  await expect(
    setBotGroupMemberPaused(groups, { groupId: 'rollback', botId: 'scout', paused: true })
  ).rejects.toThrow('batch update failed')
  expect(groups.store.get('rollback').revision).toBe(1)
  expect(groups.store.get('rollback').members[0]?.paused).toBeUndefined()
  expect(db.getTeamMemberBatch('op-pause-rollback')?.state).toBe('prepared')
  abandon.mockImplementation((input) => original(input))
  await setBotGroupMemberPaused(groups, { groupId: 'rollback', botId: 'scout', paused: true })
  expect(db.getTeamMemberBatch('op-pause-rollback')?.state).toBe('abandoned')
  expect(groups.store.get('rollback').members[0]?.paused).toBe(true)
})

it('withdrawing queued turns abandons only that members named operations and leaves retryable state intact', async () => {
  const { db, groups } = world()
  const scout: Member = { botId: 'scout', sessionId: 'bot-group-member-w-scout' }
  const other: Member = { botId: 'other', sessionId: 'bot-group-member-w-other' }
  const elsewhere: Member = { botId: 'scout', sessionId: 'bot-group-member-w-elsewhere' }
  groups.store.put(makeGroup('w1', [scout, other]))
  groups.store.put(makeGroup('w2', [elsewhere]))
  const withdrawn = appendTurn(groups, 'w1', scout, 'op-withdrawn')
  const kept = appendTurn(groups, 'w1', scout, 'op-kept')
  const otherTurn = appendTurn(groups, 'w1', other, 'op-other')
  for (const [groupId, member] of [
    ['w1', scout],
    ['w1', other],
    ['w2', elsewhere]
  ] as const) {
    db.ensureTeamMemberCursor({
      groupId,
      memberId: member.sessionId,
      botId: member.botId,
      roomId: '',
      now: 1
    })
  }
  freeze(db, 'op-withdrawn', 'w1', scout.sessionId, 2)
  freeze(db, 'op-kept', 'w1', scout.sessionId, 3)
  freeze(db, 'op-other', 'w1', other.sessionId, 4)
  freeze(db, 'op-elsewhere', 'w2', elsewhere.sessionId, 5)
  await settleWithdrawnGroupTurns(groups, scout.sessionId, [
    'op-withdrawn',
    'op-other',
    'op-missing'
  ])
  const terminal = db.getTeamMemberBatch('op-withdrawn')
  expect(terminal?.state).toBe('abandoned')
  expect(db.getTeamMemberBatch('op-kept')?.state).toBe('prepared')
  expect(db.getTeamMemberBatch('op-other')?.state).toBe('prepared')
  expect(db.getTeamMemberBatch('op-elsewhere')?.state).toBe('prepared')
  expect(groups.store.message(withdrawn.id)?.turns[0]).toMatchObject({
    failure: { code: 'groupTurnInactive' }
  })
  expect(groups.store.message(kept.id)?.turns[0]?.error).toBeUndefined()
  expect(groups.store.message(otherTurn.id)?.turns[0]?.error).toBeUndefined()
  for (const [groupId, memberId] of [
    ['w1', scout.sessionId],
    ['w1', other.sessionId],
    ['w2', elsewhere.sessionId]
  ] as const) {
    expect(db.getTeamMemberCursor(groupId, memberId)?.ackedSeq).toBe(0)
  }
  await settleWithdrawnGroupTurns(groups, scout.sessionId, ['op-withdrawn'])
  expect(db.getTeamMemberBatch('op-withdrawn')).toEqual(terminal)
  expect(db.getTeamMemberBatch('op-kept')?.state).toBe('prepared')
})
