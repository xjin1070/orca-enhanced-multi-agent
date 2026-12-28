import type { BotGroupMember } from '../../shared/bots/groups/bot-group'

/** In-memory reservations pending until the group/member record is durably stored. Never serialized. */
export type PendingBotSeat = {
  botId: string
  sessionId: string
  seatHome: NonNullable<BotGroupMember['seatHome']>
}

const pending = new Map<string, PendingBotSeat>()

export function reservePendingBotSeat(seat: PendingBotSeat): () => void {
  pending.set(seat.sessionId, seat)
  return () => {
    if (pending.get(seat.sessionId) === seat) pending.delete(seat.sessionId)
  }
}

/** A persisted seat takes precedence; on that proof the temporary reservation can be forgotten. */
export function pendingBotSeatOf(sessionId: string, botId?: string): PendingBotSeat | null {
  const seat = pending.get(sessionId)
  return seat && (botId === undefined || seat.botId === botId) ? seat : null
}

export function forgetPendingBotSeat(sessionId: string): void {
  pending.delete(sessionId)
}

export function settlePendingBotSeats(sessionIds: readonly string[]): void {
  for (const sessionId of sessionIds) pending.delete(sessionId)
}

export function pendingBotSeatCount(): number {
  return pending.size
}
