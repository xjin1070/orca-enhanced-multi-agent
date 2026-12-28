import { describe, expect, it } from 'vitest'
import {
  findTeamContextOriginal,
  isOwnTeamCompletedReply,
  readTeamContextOriginals,
  teamEventRoomVisible,
  teamEventVisibleToMember,
  TEAM_CONTEXT_ORIGINAL_MAX_LIMIT
} from './team-context-reader'
import type { TeamEvent } from './team-context-types'

function event(seq: number, options: Partial<TeamEvent> = {}): TeamEvent {
  return {
    seq,
    eventId: `evt-${seq}`,
    groupId: 'g1',
    roomId: null,
    kind: 'message.posted',
    actor: { kind: 'owner' },
    payloadVersion: 1,
    payload: { text: `original-${seq}` },
    sourceKind: 'message',
    sourceKey: `message:${seq}`,
    createdAt: seq,
    ...options
  }
}

function reply(
  seq: number,
  botId: string,
  operationId: string,
  text: string,
  groupId = 'g1'
): TeamEvent {
  return event(seq, {
    groupId,
    roomId: '',
    kind: 'message.reply_completed',
    actor: { kind: 'bot', id: botId, name: botId },
    operationId,
    payload: { reply: text, operationId, outcome: 'success' }
  })
}

const ownedOperationIds = new Set(['op-own', 'op-b'])
const events: TeamEvent[] = [
  event(1, { payload: Object.freeze({ text: 'group-wide-original' }) }),
  event(2, { roomId: '', payload: { text: 'main-room-original' } }),
  reply(3, 'bot-a', 'op-own', 'own-seat-reply'),
  reply(5, 'bot-a', 'op-other-seat', 'same-bot-other-seat-reply'),
  event(8, {
    roomId: '',
    actor: { kind: 'bot', id: 'bot-a', name: 'bot-a' },
    payload: { text: 'own-post-stays-visible' }
  }),
  event(13, {
    roomId: 'thread-a',
    kind: 'message.reply_completed',
    actor: { kind: 'bot', id: 'bot-b', name: 'bot-b' },
    operationId: 'op-b',
    payload: { reply: 'thread-a-original', operationId: 'op-b' }
  }),
  event(21, { groupId: 'g2', payload: { text: 'other-group-original' } }),
  reply(34, 'bot-z', 'op-own', 'other-bot-with-owned-op'),
  event(55, {
    roomId: '',
    kind: 'task.updated',
    actor: { kind: 'system', name: 'task-pool' },
    entityKind: 'task',
    entityId: 't1',
    entityRevision: 2,
    payload: { changed: ['progress'] }
  }),
  event(89, { roomId: 'thread-b', payload: { text: 'thread-b-original' } })
]
const snapshot = { events: Object.freeze(events), ownedOperationIds }
const mainViewer = { groupId: 'g1', memberId: 'seat-a', roomId: '', botId: 'bot-a' }

describe('team context original reader', () => {
  it('returns lossless originals for the same group and visible rooms only', () => {
    const page = readTeamContextOriginals(snapshot, { ...mainViewer, fromSeq: 1, limit: 200 })
    expect(page.events.map((item) => item.seq)).toEqual([1, 2, 5, 8, 34, 55])
    expect(page.returned).toBe(6)
    expect(page.hasMore).toBe(false)
    expect(page.nextFromSeq).toBeNull()
    expect(page.events[0]).toBe(events[0])
    expect(page.events[0]!.payload).toEqual({ text: 'group-wide-original' })
    expect(page.events[2]!.payload).toEqual({
      reply: 'same-bot-other-seat-reply',
      operationId: 'op-other-seat',
      outcome: 'success'
    })
    expect(page.events[3]!.payload).toEqual({ text: 'own-post-stays-visible' })
    expect(page.events[4]!.payload).toEqual({
      reply: 'other-bot-with-owned-op',
      operationId: 'op-own',
      outcome: 'success'
    })
    expect(page.events.map((item) => item.seq)).not.toContain(3)
    expect(page.events.map((item) => item.seq)).not.toContain(13)
    expect(page.events.map((item) => item.seq)).not.toContain(21)
    expect(page.events.map((item) => item.seq)).not.toContain(89)
  })

  it('hides only a proven own completed reply and keeps the event when proof is missing', () => {
    const withoutProof = readTeamContextOriginals(
      { events },
      { ...mainViewer, fromSeq: 1, limit: 200 }
    )
    expect(withoutProof.events.map((item) => item.seq)).toEqual([1, 2, 3, 5, 8, 34, 55])
    const wrongBot = readTeamContextOriginals(
      { events, ownedOperationIds },
      { ...mainViewer, botId: 'bot-other', fromSeq: 1, limit: 200 }
    )
    expect(wrongBot.events.map((item) => item.seq)).toContain(3)
    const threadViewer = {
      groupId: 'g1',
      memberId: 'seat-t',
      roomId: 'thread-a',
      botId: 'bot-b',
      fromSeq: 1,
      limit: 200
    }
    expect(
      readTeamContextOriginals({ events }, threadViewer).events.map((item) => item.seq)
    ).toEqual([1, 13])
    expect(
      readTeamContextOriginals({ events, ownedOperationIds }, threadViewer).events.map(
        (item) => item.seq
      )
    ).toEqual([1])
    expect(
      readTeamContextOriginals(snapshot, { ...mainViewer, fromSeq: 1, limit: 200 }).events.map(
        (item) => item.seq
      )
    ).not.toContain(3)
  })

  it('applies inclusive seq bounds, gaps and deterministic pagination', () => {
    const first = readTeamContextOriginals(snapshot, {
      ...mainViewer,
      fromSeq: 2,
      throughSeq: 34,
      limit: 2
    })
    expect(first.fromSeq).toBe(2)
    expect(first.throughSeq).toBe(34)
    expect(first.events.map((item) => item.seq)).toEqual([2, 5])
    expect(first.hasMore).toBe(true)
    expect(first.nextFromSeq).toBe(6)

    const second = readTeamContextOriginals(snapshot, {
      ...mainViewer,
      fromSeq: first.nextFromSeq!,
      throughSeq: 34,
      limit: 2
    })
    expect(second.events.map((item) => item.seq)).toEqual([8, 34])
    expect(second.hasMore).toBe(false)
    expect(second.nextFromSeq).toBeNull()

    const inclusive = readTeamContextOriginals(snapshot, {
      ...mainViewer,
      fromSeq: 5,
      throughSeq: 8
    })
    expect(inclusive.events.map((item) => item.seq)).toEqual([5, 8])

    const hiddenOnly = readTeamContextOriginals(snapshot, {
      ...mainViewer,
      fromSeq: 3,
      throughSeq: 4
    })
    expect(hiddenOnly.events).toEqual([])
    expect(hiddenOnly.hasMore).toBe(false)
    expect(hiddenOnly.nextFromSeq).toBeNull()

    for (const [fromSeq, throughSeq] of [
      [5, 1],
      [0, 10],
      [Number.NaN, 10],
      [1, 2.5]
    ] as const) {
      const invalid = readTeamContextOriginals(snapshot, {
        ...mainViewer,
        fromSeq,
        throughSeq
      })
      expect(invalid.events).toEqual([])
      expect(invalid.hasMore).toBe(false)
    }
  })

  it('clamps limits, stays read-only and returns identical pages for shuffled or repeated input', () => {
    const request = { ...mainViewer, fromSeq: 1, limit: 1 }
    const zero = readTeamContextOriginals(snapshot, { ...request, limit: 0 })
    expect(zero.events.map((item) => item.seq)).toEqual([1])
    expect(zero.hasMore).toBe(true)
    expect(zero.nextFromSeq).toBe(2)
    const huge = readTeamContextOriginals(snapshot, {
      ...request,
      limit: TEAM_CONTEXT_ORIGINAL_MAX_LIMIT + 500
    })
    expect(huge.returned).toBe(6)
    const before = JSON.stringify(events)
    const normal = readTeamContextOriginals(snapshot, { ...mainViewer, fromSeq: 1, limit: 200 })
    const again = readTeamContextOriginals(snapshot, { ...mainViewer, fromSeq: 1, limit: 200 })
    const reversed = readTeamContextOriginals(
      { events: events.toReversed(), ownedOperationIds },
      { ...mainViewer, fromSeq: 1, limit: 200 }
    )
    expect(again).toEqual(normal)
    expect(reversed).toEqual(normal)
    expect(JSON.stringify(events)).toBe(before)
  })

  it('looks up one original by seq under the same visibility rules', () => {
    expect(findTeamContextOriginal(snapshot, mainViewer, 5)).toBe(events[3])
    expect(findTeamContextOriginal(snapshot, mainViewer, 1)).toBe(events[0])
    expect(findTeamContextOriginal(snapshot, mainViewer, 3)).toBeNull()
    expect(findTeamContextOriginal(snapshot, mainViewer, 13)).toBeNull()
    expect(findTeamContextOriginal(snapshot, mainViewer, 21)).toBeNull()
    expect(findTeamContextOriginal(snapshot, mainViewer, 999)).toBeNull()
    expect(findTeamContextOriginal(snapshot, mainViewer, 0)).toBeNull()
    expect(findTeamContextOriginal(snapshot, mainViewer, Number.NaN)).toBeNull()
  })

  it('exposes the visibility predicates used by the reader', () => {
    expect(teamEventRoomVisible(events[0]!, 'anything')).toBe(true)
    expect(teamEventRoomVisible(events[1]!, '')).toBe(true)
    expect(teamEventRoomVisible(events[5]!, '')).toBe(false)
    expect(teamEventRoomVisible(events[5]!, 'thread-a')).toBe(true)
    expect(isOwnTeamCompletedReply(events[2]!, { botId: 'bot-a', ownedOperationIds })).toBe(true)
    expect(isOwnTeamCompletedReply(events[2]!, { botId: 'bot-x', ownedOperationIds })).toBe(false)
    expect(
      isOwnTeamCompletedReply(events[2]!, { botId: 'bot-a', ownedOperationIds: new Set() })
    ).toBe(false)
    expect(isOwnTeamCompletedReply(events[4]!, { botId: 'bot-a', ownedOperationIds })).toBe(false)
    const viewer = { groupId: 'g1', roomId: '', botId: 'bot-a', ownedOperationIds }
    expect(teamEventVisibleToMember(events[2]!, viewer)).toBe(false)
    expect(teamEventVisibleToMember(events[4]!, viewer)).toBe(true)
  })
})
