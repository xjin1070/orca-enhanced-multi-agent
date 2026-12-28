import { afterEach, expect, it } from 'vitest'
import type { BotGroup, BotGroupMessage, BotGroupTurn } from '../../shared/bots/groups/bot-group'
import type { Bot } from '../../shared/bot-types'
import { prepareGroupMailBody } from './groups/bot-group-peer-requests'
import { room, setup } from './groups/bot-group-recovery.test-fixture'
import { reserveGroupTurns } from './groups/bot-group-turn-reservation'

const previousTeamContext = process.env.ORCA_TEAM_CONTEXT_V1
const GROUP_ID = 'release'
const MEMBER_SESSION = 'bot-group-member-release'

afterEach(() => {
  if (previousTeamContext === undefined) {
    delete process.env.ORCA_TEAM_CONTEXT_V1
  } else {
    process.env.ORCA_TEAM_CONTEXT_V1 = previousTeamContext
  }
})

function useV1(): void {
  process.env.ORCA_TEAM_CONTEXT_V1 = '1'
}

function useV0(): void {
  delete process.env.ORCA_TEAM_CONTEXT_V1
}

function botsOf(groups: ReturnType<typeof setup>['groups']): Bot[] {
  return groups.runtime.bots
    .list()
    .map((bot) => ({ ...bot, avatar: null, agent: 'claude' as const }))
}

function appendOwnerMessage(
  groups: ReturnType<typeof setup>['groups'],
  input: {
    messageId: string
    text: string
    threadId?: string
    turns?: BotGroupTurn[]
    createdAt?: number
  }
): BotGroupMessage {
  return groups.store.append({
    id: input.messageId,
    groupId: GROUP_ID,
    ...(input.threadId ? { threadId: input.threadId } : {}),
    author: { kind: 'owner' },
    text: input.text,
    createdAt: input.createdAt ?? 100,
    turns: input.turns ?? []
  })
}

async function reserveAndAppend(
  groups: ReturnType<typeof setup>['groups'],
  options: {
    operationPrefix: string
    messageId: string
    text: string
    threadId?: string
    botIds?: string[]
    createdAt?: number
  }
) {
  const botIds = options.botIds ?? ['scout']
  const group = groups.store.room(GROUP_ID, options.threadId)
  const reserved = await reserveGroupTurns(
    groups,
    group,
    options.threadId,
    botsOf(groups),
    botIds,
    (botId) => `${options.operationPrefix}:${botId}`
  )
  const message = groups.store.append(
    {
      id: options.messageId,
      groupId: GROUP_ID,
      ...(options.threadId ? { threadId: options.threadId } : {}),
      author: { kind: 'owner' },
      text: options.text,
      createdAt: options.createdAt ?? 200,
      // Reservation tests freeze the trigger without starting a native session: an empty frozen
      // item list keeps completedGroupReplies from looking for a structured host, while
      // leaving reply undefined so no synthetic reply_completed event is projected.
      turns: reserved.turns.map((turn) => ({ ...turn, frozenItems: [] }))
    },
    reserved.contexts
  )
  const operationId = `${options.operationPrefix}:${botIds[0]}`
  return {
    message,
    reserved,
    operationId,
    context: reserved.contexts.get(operationId) ?? '',
    group
  }
}

function completeAndAck(
  db: ReturnType<typeof setup>['db'],
  input: {
    operationId: string
    messageId: string
    memberId?: string
    now?: number
  }
): number {
  const memberId = input.memberId ?? MEMBER_SESSION
  const now = input.now ?? 5_000
  const sourceKey = `message:${input.messageId}:posted`
  const triggerSeq = db.teamEventSeqForSource('message', sourceKey)
  if (triggerSeq === null) {
    throw new Error('The delivered trigger has no team event.')
  }
  expect(
    db.acknowledgeCompletedTeamBatch({
      groupId: GROUP_ID,
      memberId,
      operationId: input.operationId,
      now
    })
  ).toBe(true)
  expect(
    db.acknowledgeDeliveredTeamTrigger({
      groupId: GROUP_ID,
      memberId,
      operationId: input.operationId,
      triggerSeq,
      triggerSourceKey: sourceKey,
      now: now + 1
    })
  ).toBe(true)
  return triggerSeq
}

function seatState(db: ReturnType<typeof setup>['db'], memberId = MEMBER_SESSION): unknown {
  return db.db
    .prepare(
      'SELECT last_mode, baseline_source, resume_seq FROM team_context_seat_modes WHERE group_id = ? AND member_id = ?'
    )
    .get(GROUP_ID, memberId)
}

function textOf(block: unknown): string {
  if (
    typeof block !== 'object' ||
    block === null ||
    !('type' in block) ||
    block.type !== 'text' ||
    !('text' in block) ||
    typeof block.text !== 'string'
  ) {
    throw new Error('Expected a text block in the prepared mailbox body.')
  }
  return block.text
}

it('migrates a legacy room at its latest visible seq without replaying old chat', async () => {
  useV0()
  const { db, groups } = setup()
  groups.store.put(room())
  for (let index = 1; index <= 3; index += 1) {
    appendOwnerMessage(groups, {
      messageId: `old-chat-${index}`,
      text: `OLD_CHAT_${index}`
    })
  }
  // A V0 wake is how a group already in service records that it predates V1.
  const v0 = await reserveGroupTurns(
    groups,
    groups.store.get(GROUP_ID),
    undefined,
    botsOf(groups),
    ['scout'],
    (botId) => `legacy-wake:${botId}`
  )
  expect(v0.turns).toHaveLength(1)
  useV1()
  const oldLatest = db.latestVisibleTeamEventSeq(GROUP_ID, '')
  expect(oldLatest).toBe(3)
  const first = await reserveAndAppend(groups, {
    operationPrefix: 'v1-first',
    messageId: 'v1-first-msg',
    text: 'FIRST_V1_TRIGGER'
  })
  expect(db.getTeamMemberCursor(GROUP_ID, MEMBER_SESSION)).toMatchObject({
    roomId: '',
    migrationBaselineSeq: oldLatest,
    ackedSeq: oldLatest
  })
  expect(db.getTeamMemberBatch(first.operationId)).toMatchObject({
    fromSeq: oldLatest + 1,
    throughSeq: oldLatest,
    state: 'prepared'
  })
  expect(first.context).toContain(`<team_context coverage="seq ${oldLatest + 1}..${oldLatest}"`)
  expect(first.context).toContain(
    `<team_baseline kind="legacy-migration" baseline_seq="${oldLatest}">`
  )
  expect(first.context).toContain('not delivered as V1 unread backlog')
  expect(first.context).not.toContain('OLD_CHAT_')
  expect(first.context.trimEnd().endsWith('</team_context>')).toBe(true)
  expect(seatState(db)).toMatchObject({
    last_mode: 'v1',
    baseline_source: 'legacy-migration',
    resume_seq: null
  })
  const firstTrigger = completeAndAck(db, {
    operationId: first.operationId,
    messageId: 'v1-first-msg'
  })
  expect(firstTrigger).toBe(oldLatest + 1)
  expect(db.getTeamMemberCursor(GROUP_ID, MEMBER_SESSION)?.ackedSeq).toBe(oldLatest + 1)
  const second = await reserveAndAppend(groups, {
    operationPrefix: 'v1-second',
    messageId: 'v1-second-msg',
    text: 'SECOND_V1_TRIGGER'
  })
  expect(db.getTeamMemberBatch(second.operationId)).toMatchObject({
    fromSeq: oldLatest + 2,
    throughSeq: oldLatest + 1,
    state: 'prepared'
  })
  expect(second.context).not.toContain('OLD_CHAT_')
  expect(second.context).not.toContain('FIRST_V1_TRIGGER')
  expect(second.context).not.toContain('team_baseline')
  expect(completeAndAck(db, { operationId: second.operationId, messageId: 'v1-second-msg' })).toBe(
    oldLatest + 2
  )
})

it('does not replay V0-seen events when V1 resumes', async () => {
  useV1()
  const { db, groups } = setup()
  groups.store.put(room())
  const first = await reserveAndAppend(groups, {
    operationPrefix: 'm1',
    messageId: 'm1-msg',
    text: 'V1_FIRST_MESSAGE'
  })
  expect(first.context).toContain('(No visible events in this range.)')
  const firstSeq = completeAndAck(db, { operationId: first.operationId, messageId: 'm1-msg' })
  expect(firstSeq).toBe(1)
  useV0()
  await reserveAndAppend(groups, {
    operationPrefix: 'm2',
    messageId: 'm2-msg',
    text: 'V0_SEEN_FIRST'
  })
  await reserveAndAppend(groups, {
    operationPrefix: 'm3',
    messageId: 'm3-msg',
    text: 'V0_SEEN_SECOND'
  })
  // V0 has its own legacy context and never acks V1 cursors.
  expect(db.getTeamMemberCursor(GROUP_ID, MEMBER_SESSION)?.ackedSeq).toBe(firstSeq)
  expect(seatState(db)).toMatchObject({ last_mode: 'v0' })
  useV1()
  const latestBeforeResume = db.latestVisibleTeamEventSeq(GROUP_ID, '')
  expect(latestBeforeResume).toBe(3)
  const resumed = await reserveAndAppend(groups, {
    operationPrefix: 'm4',
    messageId: 'm4-msg',
    text: 'V1_RESUMED_TRIGGER'
  })
  expect(db.getTeamMemberCursor(GROUP_ID, MEMBER_SESSION)).toMatchObject({
    ackedSeq: latestBeforeResume,
    migrationBaselineSeq: 0
  })
  expect(db.getTeamMemberBatch(resumed.operationId)).toMatchObject({
    fromSeq: 4,
    throughSeq: latestBeforeResume,
    state: 'prepared'
  })
  expect(resumed.context).toContain(
    `<team_baseline kind="v0-resume" baseline_seq="${latestBeforeResume}">`
  )
  expect(resumed.context).toContain('not replayed as V1 unread')
  expect(resumed.context).not.toContain('V0_SEEN_FIRST')
  expect(resumed.context).not.toContain('V0_SEEN_SECOND')
  expect(resumed.context).not.toContain('V1_FIRST_MESSAGE')
  expect(seatState(db)).toMatchObject({
    last_mode: 'v1',
    baseline_source: 'fresh-zero',
    resume_seq: latestBeforeResume
  })
  expect(completeAndAck(db, { operationId: resumed.operationId, messageId: 'm4-msg' })).toBe(4)
  const after = await reserveAndAppend(groups, {
    operationPrefix: 'm5',
    messageId: 'm5-msg',
    text: 'V1_AFTER_RESUME'
  })
  expect(after.context).not.toContain('team_baseline')
  expect(after.context).not.toContain('V0_SEEN_')
  expect(db.getTeamMemberBatch(after.operationId)).toMatchObject({
    fromSeq: 5,
    throughSeq: 4,
    state: 'prepared'
  })
  expect(completeAndAck(db, { operationId: after.operationId, messageId: 'm5-msg' })).toBe(5)
})

it('marks an existing V1 cursor interrupted by a V0 mailbox preparation', async () => {
  useV1()
  const { db, groups } = setup()
  groups.store.put(room())
  const first = await reserveAndAppend(groups, {
    operationPrefix: 'mail-v1-first',
    messageId: 'mail-v1-first-msg',
    text: 'V1_BEFORE_MAIL'
  })
  const firstSeq = completeAndAck(db, {
    operationId: first.operationId,
    messageId: 'mail-v1-first-msg'
  })
  useV0()
  appendOwnerMessage(groups, { messageId: 'v0-mail-event', text: 'V0_MAIL_WINDOW_EVENT' })
  const input = {
    sessionId: MEMBER_SESSION,
    operationId: 'v0-mail-prepare',
    body: { blocks: [{ type: 'text', text: 'original v0 mail body' }] }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: prepareBody only reads sessionId, operationId and body.
  const untouched = prepareGroupMailBody(groups, input as never)
  expect(untouched).toBe(input.body)
  expect(db.getTeamMemberBatch('v0-mail-prepare')).toBeNull()
  expect(db.getTeamMemberCursor(GROUP_ID, MEMBER_SESSION)?.ackedSeq).toBe(firstSeq)
  expect(seatState(db)).toMatchObject({ last_mode: 'v0' })
  useV1()
  const resumed = await reserveAndAppend(groups, {
    operationPrefix: 'mail-v1-resume',
    messageId: 'mail-v1-resume-msg',
    text: 'V1_AFTER_V0_MAIL'
  })
  expect(db.getTeamMemberCursor(GROUP_ID, MEMBER_SESSION)?.ackedSeq).toBe(firstSeq + 1)
  expect(resumed.context).toContain('<team_baseline kind="v0-resume"')
  expect(resumed.context).not.toContain('V0_MAIL_WINDOW_EVENT')
})

it('gives a new thread seat a baseline beyond old main-room chat and global facts', async () => {
  useV1()
  const { db, groups } = setup()
  const threadId = 'bot-group-thread-baseline'
  const threadMember = { botId: 'scout', sessionId: 'bot-group-member-thread' }
  const group: BotGroup = {
    ...room(),
    formerSessionIds: [],
    threads: [{ id: threadId, createdAt: 50, members: [threadMember], formerSessionIds: [] }]
  }
  groups.store.put(group)
  appendOwnerMessage(groups, { messageId: 'main-old', text: 'MAIN_ROOM_OLD_CHAT' })
  const globalEvent = db.appendTeamEvent({
    groupId: GROUP_ID,
    roomId: null,
    kind: 'task.updated',
    actor: { kind: 'system' },
    entityKind: 'task',
    entityId: 'task-old',
    entityRevision: 2,
    payload: { title: 'OLD_GLOBAL_TASK' },
    sourceKind: 'task',
    sourceKey: 'task:task-old:2',
    createdAt: 10
  })
  expect(globalEvent.event.seq).toBe(2)
  const threadGroup = groups.store.room(GROUP_ID, threadId)
  const reserved = await reserveGroupTurns(
    groups,
    threadGroup,
    threadId,
    botsOf(groups),
    ['scout'],
    (botId) => `thread-first:${botId}`
  )
  const operationId = 'thread-first:scout'
  const context = reserved.contexts.get(operationId) ?? ''
  expect(db.getTeamMemberCursor(GROUP_ID, threadMember.sessionId)).toMatchObject({
    roomId: threadId,
    migrationBaselineSeq: 2,
    ackedSeq: 2
  })
  // Only the thread room was initialized; the main room keeps its own lifecycle.
  expect(db.getTeamMemberCursor(GROUP_ID, MEMBER_SESSION)).toBeNull()
  expect(db.getTeamMemberBatch(operationId)).toMatchObject({
    fromSeq: 3,
    throughSeq: 2,
    state: 'prepared'
  })
  expect(context).toContain('<team_context coverage="seq 3..2" visible_events="0"')
  expect(context).toContain('<team_baseline kind="new-seat" baseline_seq="2">')
  expect(context).toContain('not a snapshot of existing tasks, files or decisions')
  expect(context).not.toContain('MAIN_ROOM_OLD_CHAT')
  expect(context).not.toContain('OLD_GLOBAL_TASK')
  expect(seatState(db, threadMember.sessionId)).toMatchObject({
    last_mode: 'v1',
    baseline_source: 'new-seat',
    resume_seq: null
  })
  groups.store.append(
    {
      id: 'thread-trigger',
      groupId: GROUP_ID,
      threadId,
      author: { kind: 'owner' },
      text: 'THREAD_FIRST_TRIGGER',
      createdAt: 60,
      turns: reserved.turns.map((turn) => ({ ...turn, frozenItems: [] }))
    },
    reserved.contexts
  )
  expect(
    completeAndAck(db, {
      memberId: threadMember.sessionId,
      operationId,
      messageId: 'thread-trigger'
    })
  ).toBe(3)
  appendOwnerMessage(groups, {
    messageId: 'thread-new',
    text: 'THREAD_NEW_EVENT',
    threadId,
    createdAt: 70
  })
  const next = await reserveGroupTurns(
    groups,
    threadGroup,
    threadId,
    botsOf(groups),
    ['scout'],
    () => 'thread-second:scout'
  )
  const nextContext = next.contexts.get('thread-second:scout') ?? ''
  expect(db.getTeamMemberBatch('thread-second:scout')).toMatchObject({
    fromSeq: 4,
    throughSeq: 4,
    state: 'prepared'
  })
  expect(nextContext).toContain('[4] message.posted')
  expect(nextContext).toContain('THREAD_NEW_EVENT')
  expect(nextContext).not.toContain('MAIN_ROOM_OLD_CHAT')
  expect(nextContext).not.toContain('team_baseline')
})

it('keeps existing unread messages for a native-V1 original room and registers all its seats at zero', async () => {
  useV1()
  const { db, groups } = setup({
    bots: {
      enabled: () => true,
      list: () => [
        { id: 'scout', name: 'Scout' },
        { id: 'forge', name: 'Forge' }
      ]
    }
  })
  const base = room()
  const group: BotGroup = {
    ...base,
    formerSessionIds: [],
    members: [...base.members, { botId: 'forge', sessionId: 'bot-group-member-forge' }]
  }
  groups.store.put(group)
  appendOwnerMessage(groups, { messageId: 'seed', text: 'SEED_BEFORE_FIRST_WAKE' })
  const first = await reserveAndAppend(groups, {
    operationPrefix: 'a-first',
    messageId: 'a-first-msg',
    text: 'FIRST_TRIGGER_FOR_SCOUT',
    botIds: ['scout']
  })
  expect(first.context).toContain('SEED_BEFORE_FIRST_WAKE')
  expect(first.context).not.toContain('team_baseline')
  expect(db.getTeamMemberCursor(GROUP_ID, MEMBER_SESSION)).toMatchObject({
    migrationBaselineSeq: 0,
    ackedSeq: 0
  })
  // Registering the whole room at V1 start means a seat woken later still gets the history
  // written since the group began under V1.
  expect(db.getTeamMemberCursor(GROUP_ID, 'bot-group-member-forge')).toMatchObject({
    migrationBaselineSeq: 0,
    ackedSeq: 0
  })
  appendOwnerMessage(groups, { messageId: 'for-both', text: 'WAITING_FOR_FORGE' })
  const forge = await reserveAndAppend(groups, {
    operationPrefix: 'b-first',
    messageId: 'b-first-msg',
    text: 'FIRST_TRIGGER_FOR_FORGE',
    botIds: ['forge']
  })
  expect(forge.context).toContain('SEED_BEFORE_FIRST_WAKE')
  expect(forge.context).toContain('FIRST_TRIGGER_FOR_SCOUT')
  expect(forge.context).toContain('WAITING_FOR_FORGE')
  expect(forge.context).not.toContain('team_baseline')
  expect(db.getTeamMemberBatch(forge.operationId)).toMatchObject({
    fromSeq: 1,
    state: 'prepared'
  })
})

it('backfills a legacy mailbox group before taking its baseline and keeps the frozen block reusable', () => {
  useV1()
  const { db, groups } = setup()
  groups.store.put(room())
  appendOwnerMessage(groups, { messageId: 'legacy-mail-1', text: 'LEGACY_MAIL_ONE' })
  appendOwnerMessage(groups, { messageId: 'legacy-mail-2', text: 'LEGACY_MAIL_TWO' })
  db.db.exec('DELETE FROM team_events')
  expect(db.listTeamEvents(GROUP_ID, { roomId: '' })).toHaveLength(0)
  const input = {
    sessionId: MEMBER_SESSION,
    operationId: 'mail-legacy-op',
    body: { blocks: [{ type: 'text', text: 'original mail body' }] }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: prepareBody only reads sessionId, operationId and body.
  const first = prepareGroupMailBody(groups, input as never)
  const events = db.listTeamEvents(GROUP_ID, { roomId: '' })
  expect(events).toHaveLength(2)
  const baseline = events.at(-1)?.seq
  if (baseline === undefined) {
    throw new Error('The legacy backfill stored no events.')
  }
  expect(db.getTeamMemberCursor(GROUP_ID, MEMBER_SESSION)).toMatchObject({
    migrationBaselineSeq: baseline,
    ackedSeq: baseline
  })
  expect(first.blocks[0]).toMatchObject({ type: 'text' })
  const blockText = textOf(first.blocks[0])
  expect(blockText.startsWith('<team_context coverage="seq ')).toBe(true)
  expect(blockText.trimEnd().endsWith('</team_context>')).toBe(true)
  expect(blockText).toContain(`<team_baseline kind="legacy-migration" baseline_seq="${baseline}">`)
  expect(blockText).not.toContain('LEGACY_MAIL_ONE')
  expect(blockText).not.toContain('LEGACY_MAIL_TWO')
  expect(first.blocks[1]).toEqual({ type: 'text', text: 'original mail body' })
  expect(db.getTeamMemberBatch('mail-legacy-op')).toMatchObject({
    fromSeq: baseline + 1,
    throughSeq: baseline,
    state: 'prepared'
  })
  const stored = db.getTeamMemberBatch('mail-legacy-op')?.contextText ?? ''
  expect(stored).toContain('(No visible events in this range.)')
  expect(stored).not.toContain('team_baseline')
  // The delivered annotation is inserted before the closing tag; removing it yields the stored hydration block.
  expect(blockText.startsWith(stored.slice(0, stored.lastIndexOf('</team_context>')))).toBe(true)
  expect(blockText.replace(/<team_baseline[^>]*>.*?<\/team_baseline>\n/, '').trimEnd()).toBe(
    stored.trimEnd()
  )
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a retry presents the returned prepared body.
  expect(prepareGroupMailBody(groups, { ...input, body: first } as never)).toBe(first)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: same minimal input shape as above.
  const retried = prepareGroupMailBody(groups, input as never)
  expect(textOf(retried.blocks[0])).toBe(blockText)
  expect(db.listTeamEvents(GROUP_ID, { roomId: '' })).toHaveLength(2)
  expect(db.getTeamMemberBatch('mail-legacy-op')?.state).toBe('prepared')
  // An event after the baseline is ordinary incremental V1 input for the next operation.
  appendOwnerMessage(groups, { messageId: 'mail-new', text: 'NEW_MAIL_EVENT' })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: same minimal input shape as above.
  const next = prepareGroupMailBody(groups, { ...input, operationId: 'mail-next-op' } as never)
  const nextBlockText = textOf(next.blocks[0])
  expect(nextBlockText).toContain('NEW_MAIL_EVENT')
  expect(nextBlockText).not.toContain('LEGACY_MAIL_')
  expect(nextBlockText).not.toContain('team_baseline')
  expect(db.getTeamMemberBatch('mail-next-op')).toMatchObject({
    fromSeq: baseline + 1,
    throughSeq: baseline + 1,
    state: 'prepared'
  })
  expect(db.getTeamMemberCursor(GROUP_ID, MEMBER_SESSION)?.ackedSeq).toBe(baseline)
  // Existing ack semantics still complete the frozen mailbox batch and advance only to its range.
  expect(
    db.acknowledgeCompletedTeamBatch({
      groupId: GROUP_ID,
      memberId: MEMBER_SESSION,
      operationId: 'mail-next-op',
      now: 9_000
    })
  ).toBe(true)
  expect(db.getTeamMemberCursor(GROUP_ID, MEMBER_SESSION)?.ackedSeq).toBe(baseline + 1)
})
