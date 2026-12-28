import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { TeamEventConflictError, teamEventDbMethods as methods } from './team-events-db'
import type { TeamEventInput } from '../../../../../shared/bots/team-context-types'
import { hydrateTeamContext } from '../../../../../shared/bots/team-context-hydration'

function rig() {
  const db = new DatabaseSync(':memory:')
  const call = <T>(name: keyof typeof methods, ...args: unknown[]): T =>
    (methods[name] as (...a: unknown[]) => unknown).call({ db }, ...args) as T
  return { db, call }
}

const base = (overrides: Partial<TeamEventInput> = {}): TeamEventInput => ({
  groupId: 'g1',
  roomId: null,
  kind: 'message.posted',
  actor: { kind: 'owner' },
  payload: { text: 'hello' },
  sourceKind: 'message',
  sourceKey: 'message:m1:posted',
  createdAt: 100,
  ...overrides
})

describe('team events', () => {
  it('appends idempotently with stable seq and rejects source-key content conflicts', () => {
    const { call, db } = rig()
    const first = call<{ event: { seq: number; eventId: string }; created: boolean }>(
      'appendTeamEvent',
      base({ eventId: 'evt-1' })
    )
    const retry = call<typeof first>('appendTeamEvent', base({ eventId: 'evt-1' }))
    expect(first.created).toBe(true)
    expect(retry.created).toBe(false)
    expect(retry.event).toEqual(first.event)
    expect(() =>
      call('appendTeamEvent', base({ eventId: 'evt-1', payload: { text: 'changed' } }))
    ).toThrow(TeamEventConflictError)
    expect((db.prepare('SELECT count(*) AS n FROM team_events').get() as { n: number }).n).toBe(1)
    db.close()
  })

  it('reads every visible event in seq order without a recent-message cap or silent trimming', () => {
    const { call, db } = rig()
    for (let i = 1; i <= 65; i++)
      call(
        'appendTeamEvent',
        base({ eventId: 'e' + i, sourceKey: 'm' + i, payload: { text: 'x'.repeat(500), i } })
      )
    call(
      'appendTeamEvent',
      base({
        eventId: 'other-room',
        roomId: 'thread-a',
        sourceKey: 'other',
        payload: { text: 'private thread' }
      })
    )
    call(
      'appendTeamEvent',
      base({
        eventId: 'task',
        roomId: null,
        kind: 'task.updated',
        entityKind: 'task',
        entityId: 't1',
        entityRevision: 3,
        sourceKind: 'task',
        sourceKey: 'task:t1:3',
        payload: { changed: ['progress'] }
      })
    )
    const main = call<{ seq: number }[]>('listTeamEvents', 'g1', { roomId: '', afterSeq: 0 })
    expect(main).toHaveLength(66)
    expect(main.at(-1)?.seq).toBe(67)
    expect(main.some((event) => event.seq === 66)).toBe(false)
    expect(call<unknown[]>('listTeamEvents', 'g1', { roomId: 'thread-a' })).toHaveLength(67)
    expect(
      call<unknown[]>('listTeamEvents', 'g1', { roomId: '', afterSeq: 40, throughSeq: 55 })
    ).toHaveLength(15)
    expect(call<number>('latestVisibleTeamEventSeq', 'g1', '')).toBe(67)
    db.close()
  })

  it('advances a cursor only on explicit successful ack and never moves it backwards', () => {
    const { call, db } = rig()
    const cursor = call<{ ackedSeq: number }>('ensureTeamMemberCursor', {
      groupId: 'g1',
      memberId: 'seat-a',
      botId: 'ds',
      roomId: '',
      migrationBaselineSeq: 4,
      now: 10
    })
    expect(cursor.ackedSeq).toBe(4)
    expect(call<{ ackedSeq: number }>('ackTeamMemberCursor', 'g1', 'seat-a', 66, 20).ackedSeq).toBe(
      66
    )
    expect(call<{ ackedSeq: number }>('ackTeamMemberCursor', 'g1', 'seat-a', 20, 21).ackedSeq).toBe(
      66
    )
    expect(() => call('ackTeamMemberCursor', 'g1', 'missing', 1, 22)).toThrow(
      'No team member cursor'
    )
    db.close()
  })

  it('freezes one wake batch across retries and separates admitted from completed', () => {
    const { call, db } = rig()
    const freeze = {
      operationId: 'op-1',
      groupId: 'g1',
      memberId: 'seat-a',
      fromSeq: 5,
      throughSeq: 66,
      summaryThroughSeq: 30,
      contextText: 'summary 5..30 + raw 31..66',
      now: 100
    }
    const batch = call<{ state: string }>('freezeTeamMemberBatch', freeze)
    expect(batch.state).toBe('prepared')
    expect(call<unknown>('freezeTeamMemberBatch', { ...freeze, now: 999 })).toEqual(batch)
    expect(() => call('freezeTeamMemberBatch', { ...freeze, throughSeq: 67 })).toThrow(
      TeamEventConflictError
    )
    expect(call<{ state: string }>('setTeamMemberBatchState', 'op-1', 'admitted', 101).state).toBe(
      'admitted'
    )
    expect(call<{ state: string }>('setTeamMemberBatchState', 'op-1', 'completed', 102).state).toBe(
      'completed'
    )
    expect(() => call('setTeamMemberBatchState', 'op-1', 'failed', 103)).toThrow('cannot move')
    const summary = {
      groupId: 'g1',
      memberId: 'seat-a',
      fromSeq: 5,
      throughSeq: 30,
      revision: 1,
      coveredCount: 26,
      summary: 'facts',
      generator: 'deterministic-v1',
      createdAt: 100
    }
    expect(call('appendTeamContextSummary', summary)).toEqual(summary)
    expect(call('appendTeamContextSummary', summary)).toEqual(summary)
    db.close()
  })
})

describe('team context hydration', () => {
  const ev = (seq: number, payload: unknown = { text: 'ok' }) => ({
    seq,
    eventId: 'e' + seq,
    groupId: 'g1',
    roomId: null,
    kind: 'message.posted' as const,
    actor: { kind: 'owner' as const },
    payloadVersion: 1,
    payload,
    sourceKind: 'message',
    sourceKey: 'm' + seq,
    createdAt: seq
  })
  it('keeps every raw event when the complete unread range fits', () => {
    const events = Array.from({ length: 65 }, (_, i) => ev(i + 1))
    const result = hydrateTeamContext({
      events,
      fromSeq: 1,
      throughSeq: 65,
      memberId: 'seat',
      groupId: 'g1',
      budgetChars: 24000,
      now: 1
    })
    expect(result.summary).toBeUndefined()
    expect(result.summaryThroughSeq).toBe(0)
    expect(result.rawCount).toBe(65)
    for (let i = 1; i <= 65; i++) expect(result.contextText).toContain(`[${i}] message.posted`)
    expect(result.contextText.length).toBeLessThanOrEqual(24000)
  })

  it('summarizes only an oldest prefix and keeps the newest events raw instead of truncating the tail', () => {
    const events = [
      ev(1, { text: 'A'.repeat(50_000) }),
      ev(2, { text: 'second' }),
      ev(3, { text: 'third' })
    ]
    const result = hydrateTeamContext({
      events,
      fromSeq: 1,
      throughSeq: 3,
      memberId: 'seat',
      groupId: 'g1',
      budgetChars: 3000,
      now: 42
    })
    expect(result.contextText.length).toBeLessThanOrEqual(3000)
    expect(result.summaryThroughSeq).toBe(1)
    expect(result.rawCount).toBe(2)
    expect(result.summary?.coveredCount).toBe(1)
    expect(result.summary?.generator).toBe('deterministic-v1')
    expect(result.contextText).toContain('seq="1..1"')
    expect(result.contextText).toContain(`[${1}] message.posted`)
    expect(result.contextText).toContain(
      `[${2}] message.posted · owner :: {"text":"second"}`.replace(' · ', ' · ')
    )
    expect(result.contextText).toContain('[3] message.posted')
    expect(result.contextText).toContain('"text":"third"')
    expect(result.contextText).not.toContain('A'.repeat(1000))
  })
})

describe('prepareTeamMemberBatch', () => {
  it('hydrates all unread events, persists coverage and keeps a retry frozen after newer events arrive', () => {
    const { call, db } = rig()
    call('ensureTeamMemberCursor', {
      groupId: 'g1',
      memberId: 'seat-a',
      botId: 'ds',
      roomId: '',
      now: 1
    })
    for (let i = 1; i <= 65; i++)
      call(
        'appendTeamEvent',
        base({
          eventId: 'e' + i,
          sourceKey: 'm' + i,
          createdAt: i,
          payload: { i, text: 'x'.repeat(400) }
        })
      )
    const batch = call<{
      fromSeq: number
      throughSeq: number
      summaryThroughSeq: number
      contextText: string
      state: string
    }>('prepareTeamMemberBatch', {
      operationId: 'wake-1',
      groupId: 'g1',
      memberId: 'seat-a',
      now: 100,
      budgetChars: 3000
    })
    expect(batch.fromSeq).toBe(1)
    expect(batch.throughSeq).toBe(65)
    expect(batch.summaryThroughSeq).toBeGreaterThanOrEqual(1)
    expect(batch.summaryThroughSeq).toBeLessThan(65)
    expect(batch.contextText).toContain('covered_events=')
    expect(batch.contextText).toContain('[65] message.posted')
    expect(batch.contextText.length).toBeLessThanOrEqual(3000)
    expect(
      (db.prepare('SELECT count(*) AS n FROM team_context_summaries').get() as { n: number }).n
    ).toBe(1)
    call(
      'appendTeamEvent',
      base({ eventId: 'e66', sourceKey: 'm66', createdAt: 66, payload: { i: 66 } })
    )
    const retry = call<unknown>('prepareTeamMemberBatch', {
      operationId: 'wake-1',
      groupId: 'g1',
      memberId: 'seat-a',
      now: 200,
      budgetChars: 3000
    })
    expect(retry).toEqual(batch)
    expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(0)
    const next = call<{ fromSeq: number; throughSeq: number }>('prepareTeamMemberBatch', {
      operationId: 'wake-2',
      groupId: 'g1',
      memberId: 'seat-a',
      now: 201,
      budgetChars: 3000
    })
    expect(next).toMatchObject({ fromSeq: 1, throughSeq: 66 })
    db.close()
  })
})

it('acknowledges a completed native turn idempotently and never advances on failed or abandoned batches', () => {
  const { call, db } = rig()
  call('ensureTeamMemberCursor', {
    groupId: 'g1',
    memberId: 'seat-a',
    botId: 'ds',
    roomId: '',
    now: 1
  })
  call('freezeTeamMemberBatch', {
    operationId: 'wake-ok',
    groupId: 'g1',
    memberId: 'seat-a',
    fromSeq: 1,
    throughSeq: 12,
    summaryThroughSeq: 0,
    contextText: 'ctx',
    now: 2
  })
  expect(
    call<boolean>('acknowledgeCompletedTeamBatch', {
      groupId: 'g1',
      memberId: 'seat-a',
      operationId: 'wake-ok',
      now: 3
    })
  ).toBe(true)
  expect(call<{ state: string }>('getTeamMemberBatch', 'wake-ok').state).toBe('completed')
  expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(12)
  expect(
    call<boolean>('acknowledgeCompletedTeamBatch', {
      groupId: 'g1',
      memberId: 'seat-a',
      operationId: 'wake-ok',
      now: 4
    })
  ).toBe(true)
  expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(12)
  call('freezeTeamMemberBatch', {
    operationId: 'wake-fail',
    groupId: 'g1',
    memberId: 'seat-a',
    fromSeq: 13,
    throughSeq: 20,
    summaryThroughSeq: 12,
    contextText: 'ctx2',
    now: 5
  })
  call('setTeamMemberBatchState', 'wake-fail', 'failed', 6)
  expect(
    call<boolean>('acknowledgeCompletedTeamBatch', {
      groupId: 'g1',
      memberId: 'seat-a',
      operationId: 'wake-fail',
      now: 7
    })
  ).toBe(false)
  expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(12)
  expect(
    call<boolean>('acknowledgeCompletedTeamBatch', {
      groupId: 'other',
      memberId: 'seat-a',
      operationId: 'wake-ok',
      now: 8
    })
  ).toBe(false)
  db.close()
})

it('excludes only this seat own completed replies and keeps same-bot other-seat work visible', () => {
  const { call, db } = rig()
  call('ensureTeamMemberCursor', {
    groupId: 'g1',
    memberId: 'seat-a',
    botId: 'ds',
    roomId: '',
    now: 1
  })
  // Operation ownership comes from the batch frozen for that exact seat, never from the shared botId.
  for (const [operationId, memberId] of [
    ['own-turn', 'seat-a'],
    ['other-seat-turn', 'seat-b']
  ] as const)
    call('freezeTeamMemberBatch', {
      operationId,
      groupId: 'g1',
      memberId,
      fromSeq: 1,
      throughSeq: 0,
      summaryThroughSeq: 0,
      contextText: 'ctx',
      now: 2
    })
  call(
    'appendTeamEvent',
    base({
      eventId: 'owner-trigger',
      sourceKey: 'message:m-trigger:posted',
      payload: { text: 'OWNER_TRIGGER' }
    })
  )
  call(
    'appendTeamEvent',
    base({
      eventId: 'own-reply',
      kind: 'message.reply_completed',
      actor: { kind: 'bot', id: 'ds', name: 'DS' },
      operationId: 'own-turn',
      sourceKind: 'turn',
      sourceKey: 'turn:own-turn:completed',
      payload: { reply: 'OWN_REPLY_SHOULD_NOT_REPEAT' }
    })
  )
  call(
    'appendTeamEvent',
    base({
      eventId: 'other-seat-reply',
      kind: 'message.reply_completed',
      actor: { kind: 'bot', id: 'ds', name: 'DS' },
      operationId: 'other-seat-turn',
      sourceKind: 'turn',
      sourceKey: 'turn:other-seat-turn:completed',
      payload: { reply: 'OTHER_SEAT_REPLY_VISIBLE' }
    })
  )
  call(
    'appendTeamEvent',
    base({
      eventId: 'other-seat-task',
      kind: 'task.updated',
      actor: { kind: 'bot', id: 'ds', name: 'DS' },
      entityKind: 'task',
      entityId: 't1',
      entityRevision: 2,
      sourceKind: 'task',
      sourceKey: 'task:t1:rev:2',
      payload: { title: 'CLAIMED_BY_OTHER_SEAT' }
    })
  )
  call(
    'appendTeamEvent',
    base({
      eventId: 'own-mail-line',
      kind: 'message.posted',
      actor: { kind: 'bot', id: 'ds', name: 'DS' },
      sourceKind: 'message',
      sourceKey: 'message:mail-self:posted',
      payload: { text: 'OWN_MAIL_LINE_VISIBLE' }
    })
  )
  call(
    'appendTeamEvent',
    base({
      eventId: 'unproven-own-reply',
      kind: 'message.reply_completed',
      actor: { kind: 'bot', id: 'ds', name: 'DS' },
      operationId: 'pre-team-turn',
      sourceKind: 'turn',
      sourceKey: 'turn:pre-team-turn:completed',
      payload: { reply: 'LEGACY_OWN_REPLY_VISIBLE_WITHOUT_BATCH' }
    })
  )
  call(
    'appendTeamEvent',
    base({
      eventId: 'peer-reply',
      kind: 'message.reply_completed',
      actor: { kind: 'bot', id: 'codex', name: 'Codex' },
      sourceKind: 'turn',
      sourceKey: 'turn:peer:completed',
      payload: { reply: 'PEER_REPLY_VISIBLE' }
    })
  )
  const batch = call<{ contextText: string }>('prepareTeamMemberBatch', {
    operationId: 'wake-filter',
    groupId: 'g1',
    memberId: 'seat-a',
    now: 10
  })
  expect(batch.contextText).toContain('OWNER_TRIGGER')
  expect(batch.contextText).toContain('PEER_REPLY_VISIBLE')
  expect(batch.contextText).toContain('OTHER_SEAT_REPLY_VISIBLE')
  expect(batch.contextText).toContain('CLAIMED_BY_OTHER_SEAT')
  expect(batch.contextText).toContain('OWN_MAIL_LINE_VISIBLE')
  expect(batch.contextText).toContain('LEGACY_OWN_REPLY_VISIBLE_WITHOUT_BATCH')
  expect(batch.contextText).not.toContain('OWN_REPLY_SHOULD_NOT_REPEAT')
  expect(call<number | null>('teamEventSeqForSource', 'message', 'message:m-trigger:posted')).toBe(
    1
  )
  expect(call<number | null>('teamEventSeqForSource', 'message', 'missing')).toBeNull()
  db.close()
})

it('acks a completed wake trigger across global seq gaps but refuses to skip another visible room event', () => {
  const { call, db } = rig()
  call('ensureTeamMemberCursor', {
    groupId: 'g1',
    memberId: 'seat-a',
    botId: 'ds',
    roomId: '',
    now: 1
  })
  // First wake: batch freezes an empty range before its trigger is appended.
  call('freezeTeamMemberBatch', {
    operationId: 'first-wake',
    groupId: 'g1',
    memberId: 'seat-a',
    fromSeq: 1,
    throughSeq: 0,
    summaryThroughSeq: 0,
    contextText: 'ctx',
    now: 2
  })
  // Other groups advance the global AUTOINCREMENT seq, leaving gaps in g1.
  for (const n of [1, 2, 3])
    call(
      'appendTeamEvent',
      base({ groupId: 'g-other', eventId: 'other-' + n, sourceKey: 'other:' + n, payload: { n } })
    )
  const trigger = call<{ event: { seq: number } }>(
    'appendTeamEvent',
    base({ eventId: 'trigger-1', sourceKey: 'message:m-trigger-1:posted' })
  )
  expect(trigger.event.seq).toBeGreaterThan(1)
  expect(
    call<boolean>('acknowledgeCompletedTeamBatch', {
      groupId: 'g1',
      memberId: 'seat-a',
      operationId: 'first-wake',
      now: 3
    })
  ).toBe(true)
  expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(0)
  expect(
    call<boolean>('acknowledgeDeliveredTeamTrigger', {
      groupId: 'g1',
      memberId: 'seat-a',
      operationId: 'first-wake',
      triggerSeq: trigger.event.seq,
      triggerSourceKey: 'message:m-trigger-1:posted',
      now: 4
    })
  ).toBe(true)
  expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(
    trigger.event.seq
  )
  // Second wake: another visible event lands between the frozen range and the trigger.
  call('freezeTeamMemberBatch', {
    operationId: 'second-wake',
    groupId: 'g1',
    memberId: 'seat-a',
    fromSeq: trigger.event.seq + 1,
    throughSeq: trigger.event.seq,
    summaryThroughSeq: trigger.event.seq,
    contextText: 'ctx2',
    now: 5
  })
  call('freezeTeamMemberBatch', {
    operationId: 'own-turn',
    groupId: 'g1',
    memberId: 'seat-a',
    fromSeq: 1,
    throughSeq: 0,
    summaryThroughSeq: 0,
    contextText: 'ctx',
    now: 5
  })
  call(
    'appendTeamEvent',
    base({
      eventId: 'interleaved',
      sourceKey: 'message:m-interleaved:posted',
      payload: { text: 'do not skip me' }
    })
  )
  const own = call<{ event: { seq: number } }>(
    'appendTeamEvent',
    base({
      eventId: 'own-reply',
      kind: 'message.reply_completed',
      actor: { kind: 'bot', id: 'ds', name: 'DS' },
      operationId: 'own-turn',
      sourceKind: 'turn',
      sourceKey: 'turn:own-turn:completed',
      payload: { reply: 'mine' }
    })
  )
  const trigger2 = call<{ event: { seq: number } }>(
    'appendTeamEvent',
    base({ eventId: 'trigger-2', sourceKey: 'message:m-trigger-2:posted' })
  )
  call('acknowledgeCompletedTeamBatch', {
    groupId: 'g1',
    memberId: 'seat-a',
    operationId: 'second-wake',
    now: 6
  })
  expect(
    call<boolean>('acknowledgeDeliveredTeamTrigger', {
      groupId: 'g1',
      memberId: 'seat-a',
      operationId: 'second-wake',
      triggerSeq: trigger2.event.seq,
      triggerSourceKey: 'message:m-trigger-2:posted',
      now: 7
    })
  ).toBe(false)
  expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(
    trigger.event.seq
  )
  expect(own.event.seq).toBeLessThan(trigger2.event.seq)
  db.close()
})

it('acks a self-authored mailbox trigger across a same-seat completed reply', () => {
  const { call, db } = rig()
  call('ensureTeamMemberCursor', {
    groupId: 'g1',
    memberId: 'seat-a',
    botId: 'ds',
    roomId: '',
    now: 1
  })
  call('freezeTeamMemberBatch', {
    operationId: 'mailbox-wake',
    groupId: 'g1',
    memberId: 'seat-a',
    fromSeq: 1,
    throughSeq: 0,
    summaryThroughSeq: 0,
    contextText: 'ctx',
    now: 2
  })
  call('freezeTeamMemberBatch', {
    operationId: 'seat-a-previous-turn',
    groupId: 'g1',
    memberId: 'seat-a',
    fromSeq: 1,
    throughSeq: 0,
    summaryThroughSeq: 0,
    contextText: 'ctx',
    now: 2
  })
  call(
    'appendTeamEvent',
    base({
      eventId: 'own-reply',
      kind: 'message.reply_completed',
      actor: { kind: 'bot', id: 'ds', name: 'DS' },
      operationId: 'seat-a-previous-turn',
      sourceKind: 'turn',
      sourceKey: 'turn:seat-a-previous-turn:completed',
      payload: { reply: 'mine' }
    })
  )
  const trigger = call<{ event: { seq: number } }>(
    'appendTeamEvent',
    base({
      eventId: 'mailbox-line',
      actor: { kind: 'bot', id: 'ds', name: 'DS' },
      sourceKey: 'message:mail-1:posted',
      payload: { text: 'DS followed up' }
    })
  )
  expect(
    call<boolean>('acknowledgeCompletedTeamBatch', {
      groupId: 'g1',
      memberId: 'seat-a',
      operationId: 'mailbox-wake',
      now: 3
    })
  ).toBe(true)
  expect(
    call<boolean>('acknowledgeDeliveredTeamTrigger', {
      groupId: 'g1',
      memberId: 'seat-a',
      operationId: 'mailbox-wake',
      triggerSeq: trigger.event.seq,
      triggerSourceKey: 'message:mail-1:posted',
      now: 4
    })
  ).toBe(true)
  expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(
    trigger.event.seq
  )
  db.close()
})

it('refuses trigger ack across another same-bot seat completed reply or task event', () => {
  for (const blocking of ['other-seat-reply', 'same-bot-task'] as const) {
    const { call, db } = rig()
    call('ensureTeamMemberCursor', {
      groupId: 'g1',
      memberId: 'seat-a',
      botId: 'ds',
      roomId: '',
      now: 1
    })
    call('freezeTeamMemberBatch', {
      operationId: 'wake',
      groupId: 'g1',
      memberId: 'seat-a',
      fromSeq: 1,
      throughSeq: 0,
      summaryThroughSeq: 0,
      contextText: 'ctx',
      now: 2
    })
    call('freezeTeamMemberBatch', {
      operationId: 'other-seat-turn',
      groupId: 'g1',
      memberId: 'seat-b',
      fromSeq: 1,
      throughSeq: 0,
      summaryThroughSeq: 0,
      contextText: 'ctx',
      now: 2
    })
    call(
      'appendTeamEvent',
      blocking === 'other-seat-reply'
        ? base({
            eventId: blocking,
            kind: 'message.reply_completed',
            actor: { kind: 'bot', id: 'ds', name: 'DS' },
            operationId: 'other-seat-turn',
            sourceKind: 'turn',
            sourceKey: 'turn:other-seat-turn:completed',
            payload: { reply: 'OTHER_SEAT_REPLY' }
          })
        : base({
            eventId: blocking,
            kind: 'task.updated',
            actor: { kind: 'bot', id: 'ds', name: 'DS' },
            sourceKind: 'task',
            sourceKey: 'task:t1:rev:2',
            payload: { title: 'OTHER_SEAT_CLAIM' }
          })
    )
    const trigger = call<{ event: { seq: number } }>(
      'appendTeamEvent',
      base({ eventId: 'trigger', sourceKey: 'message:m-trigger:posted' })
    )
    expect(
      call<boolean>('acknowledgeCompletedTeamBatch', {
        groupId: 'g1',
        memberId: 'seat-a',
        operationId: 'wake',
        now: 3
      })
    ).toBe(true)
    expect(
      call<boolean>('acknowledgeDeliveredTeamTrigger', {
        groupId: 'g1',
        memberId: 'seat-a',
        operationId: 'wake',
        triggerSeq: trigger.event.seq,
        triggerSourceKey: 'message:m-trigger:posted',
        now: 4
      })
    ).toBe(false)
    expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(0)
    db.close()
  }
})

describe('team batch terminal lifecycle', () => {
  it.each(['failed', 'abandoned'] as const)(
    'records %s once, refuses every ack and re-covers unread with a new operation',
    (state) => {
      const { call, db } = rig()
      call('ensureTeamMemberCursor', {
        groupId: 'g1',
        memberId: 'seat-a',
        botId: 'ds',
        roomId: '',
        now: 1
      })
      for (let n = 1; n <= 3; n++) {
        call(
          'appendTeamEvent',
          base({
            eventId: 'e' + n,
            sourceKey: 'm' + n,
            createdAt: n,
            payload: { text: 'UNREAD_READY_' + n }
          })
        )
      }
      call('freezeTeamMemberBatch', {
        operationId: 'wake-terminal',
        groupId: 'g1',
        memberId: 'seat-a',
        fromSeq: 1,
        throughSeq: 3,
        summaryThroughSeq: 0,
        contextText: 'ctx',
        now: 2
      })
      const termination = {
        operationId: 'wake-terminal',
        groupId: 'g1',
        memberId: 'seat-a',
        state,
        now: 7
      }
      expect(
        call('terminateUnconsumedTeamMemberBatch', { ...termination, groupId: 'other' })
      ).toBeNull()
      expect(
        call('terminateUnconsumedTeamMemberBatch', { ...termination, memberId: 'seat-b' })
      ).toBeNull()
      expect(call('getTeamMemberBatch', 'wake-terminal')).toMatchObject({ state: 'prepared' })
      const terminal = call<{ state: string; updatedAt: number; contextText: string }>(
        'terminateUnconsumedTeamMemberBatch',
        termination
      )
      expect(terminal).toMatchObject({ state, updatedAt: 7, contextText: 'ctx' })
      expect(
        call('terminateUnconsumedTeamMemberBatch', {
          ...termination,
          state: state === 'failed' ? 'abandoned' : 'failed',
          now: 999
        })
      ).toEqual(terminal)
      expect(call('terminateUnconsumedTeamMemberBatch', { ...termination, now: 999 })).toEqual(
        terminal
      )
      const trigger = call<{ event: { seq: number } }>(
        'appendTeamEvent',
        base({
          eventId: 'next-trigger',
          sourceKey: 'message:m-trigger:posted',
          createdAt: 8,
          payload: { text: 'NEXT_TRIGGER' }
        })
      )
      expect(
        call('acknowledgeCompletedTeamBatch', {
          groupId: 'g1',
          memberId: 'seat-a',
          operationId: 'wake-terminal',
          now: 9
        })
      ).toBe(false)
      expect(
        call('acknowledgeDeliveredTeamTrigger', {
          groupId: 'g1',
          memberId: 'seat-a',
          operationId: 'wake-terminal',
          triggerSeq: trigger.event.seq,
          triggerSourceKey: 'message:m-trigger:posted',
          now: 9
        })
      ).toBe(false)
      expect(call('getTeamMemberBatch', 'wake-terminal')).toEqual(terminal)
      expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(0)
      expect(
        call('prepareTeamMemberBatch', {
          operationId: 'wake-terminal',
          groupId: 'g1',
          memberId: 'seat-a',
          now: 10
        })
      ).toEqual(terminal)
      const retry = call<{
        state: string
        fromSeq: number
        throughSeq: number
        contextText: string
      }>('prepareTeamMemberBatch', {
        operationId: 'wake-retry',
        groupId: 'g1',
        memberId: 'seat-a',
        now: 11
      })
      expect(retry).toMatchObject({
        state: 'prepared',
        fromSeq: 1,
        throughSeq: trigger.event.seq
      })
      expect(retry.contextText).toContain('UNREAD_READY_1')
      expect(retry.contextText).toContain('UNREAD_READY_2')
      expect(retry.contextText).toContain('UNREAD_READY_3')
      expect(retry.contextText).toContain('NEXT_TRIGGER')
      expect(call('getTeamMemberBatch', 'wake-terminal')).toEqual(terminal)
      expect(
        call('acknowledgeCompletedTeamBatch', {
          groupId: 'g1',
          memberId: 'seat-a',
          operationId: 'wake-retry',
          now: 12
        })
      ).toBe(true)
      expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(
        trigger.event.seq
      )
      expect(
        call('acknowledgeCompletedTeamBatch', {
          groupId: 'g1',
          memberId: 'seat-a',
          operationId: 'wake-terminal',
          now: 13
        })
      ).toBe(false)
      expect(call('getTeamMemberBatch', 'wake-terminal')).toEqual(terminal)
      expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(
        trigger.event.seq
      )
      db.close()
    }
  )

  it('atomically abandons only outstanding batches inside every supplied group/member/operation scope', () => {
    const { call, db } = rig()
    for (const [groupId, memberId, botId] of [
      ['g1', 'seat-a', 'ds'],
      ['g1', 'seat-b', 'codex'],
      ['g2', 'seat-a', 'ds']
    ] as const) {
      call('ensureTeamMemberCursor', { groupId, memberId, botId, roomId: '', now: 1 })
    }
    const freeze = (operationId: string, groupId: string, memberId: string, now: number) =>
      call('freezeTeamMemberBatch', {
        operationId,
        groupId,
        memberId,
        fromSeq: 1,
        throughSeq: 0,
        summaryThroughSeq: 0,
        contextText: 'ctx',
        now
      })
    freeze('op-a-prepared', 'g1', 'seat-a', 10)
    freeze('op-a-admitted', 'g1', 'seat-a', 11)
    call('setTeamMemberBatchState', 'op-a-admitted', 'admitted', 12)
    freeze('op-a-completed', 'g1', 'seat-a', 13)
    call('setTeamMemberBatchState', 'op-a-completed', 'admitted', 14)
    call('setTeamMemberBatchState', 'op-a-completed', 'completed', 15)
    freeze('op-a-failed', 'g1', 'seat-a', 16)
    call('terminateUnconsumedTeamMemberBatch', {
      operationId: 'op-a-failed',
      groupId: 'g1',
      memberId: 'seat-a',
      state: 'failed',
      now: 17
    })
    freeze('op-b-prepared', 'g1', 'seat-b', 18)
    freeze('op-g2-prepared', 'g2', 'seat-a', 19)
    expect(
      call('abandonTeamMemberBatches', { groupId: 'g1', memberIds: [], operationIds: [], now: 50 })
    ).toBe(0)
    expect(
      call('abandonTeamMemberBatches', {
        groupId: 'g1',
        memberIds: ['seat-a', 'seat-a'],
        now: 50
      })
    ).toBe(2)
    expect(call('getTeamMemberBatch', 'op-a-prepared')).toMatchObject({
      state: 'abandoned',
      updatedAt: 50
    })
    expect(call('getTeamMemberBatch', 'op-a-admitted')).toMatchObject({
      state: 'abandoned',
      updatedAt: 50
    })
    expect(call('getTeamMemberBatch', 'op-a-completed')).toMatchObject({
      state: 'completed',
      updatedAt: 15
    })
    expect(call('getTeamMemberBatch', 'op-a-failed')).toMatchObject({
      state: 'failed',
      updatedAt: 17
    })
    expect(call('getTeamMemberBatch', 'op-b-prepared')).toMatchObject({
      state: 'prepared',
      updatedAt: 18
    })
    expect(call('getTeamMemberBatch', 'op-g2-prepared')).toMatchObject({
      state: 'prepared',
      updatedAt: 19
    })
    // Supplying both member and operation scopes requires both to match.
    expect(
      call('abandonTeamMemberBatches', {
        groupId: 'g1',
        memberIds: ['seat-b'],
        operationIds: ['op-a-admitted'],
        now: 60
      })
    ).toBe(0)
    expect(
      call('abandonTeamMemberBatches', {
        groupId: 'g1',
        memberIds: ['seat-b'],
        operationIds: ['op-b-prepared'],
        now: 61
      })
    ).toBe(1)
    expect(call('getTeamMemberBatch', 'op-b-prepared')).toMatchObject({
      state: 'abandoned',
      updatedAt: 61
    })
    expect(
      call('abandonTeamMemberBatches', {
        groupId: 'g2',
        operationIds: ['op-g2-prepared'],
        now: 62
      })
    ).toBe(1)
    expect(call('getTeamMemberBatch', 'op-g2-prepared')).toMatchObject({
      state: 'abandoned',
      updatedAt: 62
    })
    expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(0)
    expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-b').ackedSeq).toBe(0)
    expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g2', 'seat-a').ackedSeq).toBe(0)
    db.close()
  })
})
