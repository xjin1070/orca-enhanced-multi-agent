import { describe, expect, it } from 'vitest'
import type { OrchestrationDb } from './db/orchestration-db'
import type { MailOwnershipRow } from './db/messages/undelivered-inbox-query'
import type { StructuredMailOwner } from './mailbox/structured-pointer/structured-mailbox-pointer-host-contract'
import { ownerAdjustedOwed } from './structured-mail-owner-narrowing'

type Decision = { carried?: readonly string[]; ended?: readonly string[]; held?: true }

const row = (id: string): MailOwnershipRow => ({
  id,
  sequence: 1,
  priority: 'normal',
  thread_id: null,
  from_handle: 'sender',
  reply_to: null
})

function ownerFor(
  decide: (ids: readonly string[]) => Decision,
  mailHeld = false
): Pick<StructuredMailOwner, 'narrowBatch' | 'mailHeld'> {
  return {
    narrowBatch: (_sessionId, messages) => {
      const decision = decide(messages.map((message) => message.id))
      const carried = new Set(decision.carried ?? [])
      const ended = new Set(decision.ended ?? [])
      return {
        messages: messages.filter((message) => carried.has(message.id)),
        ended: messages.filter((message) => ended.has(message.id)).map((message) => message.id),
        ...(decision.held ? { held: true as const } : {})
      }
    },
    mailHeld: () => mailHeld
  }
}

function dbWith(ids: readonly string[]): OrchestrationDb {
  const rows = new Map(ids.map((id) => [id, row(id)]))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: ownerAdjustedOwed only reads getMessageById.
  return { inbox: { getMessageById: (id: string) => rows.get(id) } } as unknown as OrchestrationDb
}

describe('ownerAdjustedOwed whole-card coverage', () => {
  const mailbox = 'orca_session_id:member'
  const owner = ownerFor

  it('keeps an owed card only when every requested message is carried', () => {
    const db = dbWith(['m1', 'm2'])
    const carried = owner(() => ({ carried: ['m1', 'm2'] }))
    expect(ownerAdjustedOwed('owed', carried, 'seat', ['m1', 'm2'], db, mailbox)).toBe('owed')
  })

  it('retires a card as stale only when every requested message is ended', () => {
    const db = dbWith(['m1', 'm2'])
    const ended = owner(() => ({ ended: ['m1', 'm2'] }))
    expect(ownerAdjustedOwed('owed', ended, 'seat', ['m1', 'm2'], db, mailbox)).toBe('stale')
  })

  it('holds unowned root=null mail instead of keeping it owed', () => {
    const db = dbWith(['m1', 'm2'])
    const unknown = owner(() => ({}))
    expect(ownerAdjustedOwed('owed', unknown, 'seat', ['m1', 'm2'], db, mailbox)).toBe(
      'unavailable'
    )
  })

  it('holds mixed live and ended mail, partial coverage, and missing rows', () => {
    const db = dbWith(['m1', 'm2'])
    const mixed = owner(() => ({ carried: ['m1'], ended: ['m2'] }))
    const partial = owner(() => ({ carried: ['m1'] }))
    expect(ownerAdjustedOwed('owed', mixed, 'seat', ['m1', 'm2'], db, mailbox)).toBe('unavailable')
    expect(ownerAdjustedOwed('owed', partial, 'seat', ['m1', 'm2'], db, mailbox)).toBe(
      'unavailable'
    )

    const onlyFirst = dbWith(['m1'])
    const allReturnedCarried = owner((ids) => ({ carried: ids }))
    expect(
      ownerAdjustedOwed('owed', allReturnedCarried, 'seat', ['m1', 'm2'], onlyFirst, mailbox)
    ).toBe('unavailable')

    const noRows = dbWith([])
    expect(ownerAdjustedOwed('owed', allReturnedCarried, 'seat', ['m1'], noRows, mailbox)).toBe(
      'unavailable'
    )
  })

  it('preserves held and pass-through cases outside the group owner decision', () => {
    const db = dbWith(['m1'])
    const carried = owner(() => ({ carried: ['m1'] }))
    expect(ownerAdjustedOwed('owed', carried, 'seat', ['m1'], db, mailbox)).toBe('owed')
    expect(
      ownerAdjustedOwed(
        'owed',
        owner(() => ({ carried: ['m1'] }), true),
        'seat',
        ['m1'],
        db,
        mailbox
      )
    ).toBe('unavailable')
    expect(
      ownerAdjustedOwed(
        'owed',
        owner(() => ({ held: true })),
        'seat',
        ['m1'],
        db,
        mailbox
      )
    ).toBe('unavailable')
    expect(ownerAdjustedOwed('stale', carried, 'seat', ['m1'], db, mailbox)).toBe('stale')
    expect(ownerAdjustedOwed('unavailable', carried, 'seat', ['m1'], db, mailbox)).toBe(
      'unavailable'
    )
    expect(ownerAdjustedOwed('owed', carried, 'seat', [], db, mailbox)).toBe('owed')
    expect(ownerAdjustedOwed('owed', carried, 'seat', ['m1'], null, mailbox)).toBe('owed')
    expect(ownerAdjustedOwed('owed', { mailHeld: () => false }, 'seat', ['m1'], db, mailbox)).toBe(
      'owed'
    )
  })
})
