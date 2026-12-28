import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { teamEventDbMethods as methods } from './team-events-db'
const rig = () => {
  const db = new DatabaseSync(':memory:')
  const call = <T>(name: keyof typeof methods, ...args: unknown[]): T =>
    (methods[name] as (...a: unknown[]) => unknown).call({ db }, ...args) as T
  return { db, call }
}
const base = (o: Record<string, unknown> = {}) => ({
  groupId: 'g1',
  roomId: null,
  kind: 'message.posted',
  actor: { kind: 'owner' },
  payload: { text: 'x' },
  sourceKind: 'message',
  sourceKey: 'm:' + Math.random(),
  createdAt: 1,
  ...o
})
it('reads own originals read-only using batch ownership proof and keeps other seat same-bot replies visible', () => {
  const { db, call } = rig()
  try {
    call('ensureTeamMemberCursor', {
      groupId: 'g1',
      memberId: 'seat-a',
      botId: 'ds',
      roomId: '',
      now: 1
    })
    call('freezeTeamMemberBatch', {
      operationId: 'own-op',
      groupId: 'g1',
      memberId: 'seat-a',
      fromSeq: 1,
      throughSeq: 0,
      summaryThroughSeq: 0,
      contextText: 'ctx',
      now: 2
    })
    call('appendTeamEvent', base({ eventId: 'e-owner', sourceKey: 'message:m1:posted' }))
    call(
      'appendTeamEvent',
      base({
        eventId: 'e-own',
        kind: 'message.reply_completed',
        actor: { kind: 'bot', id: 'ds' },
        operationId: 'own-op',
        sourceKind: 'turn',
        sourceKey: 'turn:own:done'
      })
    )
    call('appendTeamEvent', base({ groupId: 'g2', eventId: 'e-other-group', sourceKey: 'other' }))
    const a = call<{ returned: number; events: { eventId: string }[] }>(
      'readTeamContextOriginalsPage',
      { groupId: 'g1', memberId: 'seat-a', roomId: '', botId: 'ds', fromSeq: 1 }
    )
    expect(a.returned).toBe(1)
    expect(a.events.map((e) => e.eventId)).toEqual(['e-owner'])
    const b = call<{ returned: number; events: { eventId: string }[] }>(
      'readTeamContextOriginalsPage',
      { groupId: 'g1', memberId: 'seat-b', roomId: '', botId: 'ds', fromSeq: 1 }
    )
    expect(b.events.map((e) => e.eventId)).toEqual(['e-owner', 'e-own'])
    expect(call<{ ackedSeq: number }>('getTeamMemberCursor', 'g1', 'seat-a').ackedSeq).toBe(0)
  } finally {
    db.close()
  }
})
