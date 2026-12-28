import { expect, it } from 'vitest'
import { actorForSeat } from './bot-session-actor'
import {
  forgetPendingBotSeat,
  pendingBotSeatCount,
  pendingBotSeatOf,
  reservePendingBotSeat,
  settlePendingBotSeats
} from './bot-seat-registry'
import type { Bot } from '../../shared/bot-types'

it('exposes a pending seat before persistence and clears only its own reservation', () => {
  const seat = {
    botId: 'ds',
    sessionId: 'seat-session-1',
    seatHome: { seatId: 'seat-uuid', folder: 'group-seat-x-ds', folderWorkspaceId: 'seat-ws' }
  }
  const before = pendingBotSeatCount()
  const release = reservePendingBotSeat(seat)
  expect(pendingBotSeatOf('seat-session-1', 'ds')).toEqual(seat)
  expect(pendingBotSeatOf('seat-session-1', 'other')).toBeNull()
  const actor = actorForSeat(
    { id: 'ds', name: 'DS', folder: 'dsbot', folderWorkspaceId: 'home-ds' } as Bot,
    seat.seatHome,
    null
  )
  expect(actor.memoryOwnerKey).toBe('seat:seat-uuid')
  expect(actor.bot.memoryOwnerKey).toBe('seat:seat-uuid')
  expect(actor.bot.folderWorkspaceId).toBe('seat-ws')
  release()
  expect(pendingBotSeatOf('seat-session-1')).toBeNull()
  expect(pendingBotSeatCount()).toBe(before)
  const second = reservePendingBotSeat(seat)
  forgetPendingBotSeat('seat-session-1')
  second()
  expect(pendingBotSeatCount()).toBe(before)
})

it('settles only durably committed sessions and leaves concurrent pending seats untouched', () => {
  const before = pendingBotSeatCount()
  const home = { seatId: 'seat-uuid-2', folder: 'group-seat-x-ds2', folderWorkspaceId: 'seat-ws-2' }
  reservePendingBotSeat({ botId: 'ds', sessionId: 'committed-session', seatHome: home })
  reservePendingBotSeat({
    botId: 'other',
    sessionId: 'still-starting-session',
    seatHome: { ...home, seatId: 'seat-uuid-3', folderWorkspaceId: 'seat-ws-3' }
  })
  settlePendingBotSeats(['committed-session'])
  expect(pendingBotSeatOf('committed-session')).toBeNull()
  expect(pendingBotSeatOf('still-starting-session')?.botId).toBe('other')
  settlePendingBotSeats(['still-starting-session'])
  expect(pendingBotSeatCount()).toBe(before)
})
