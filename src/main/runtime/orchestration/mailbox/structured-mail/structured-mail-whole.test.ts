import { expect, it } from 'vitest'
import { OrchestrationDb } from '../../db/orchestration-db'
import '../../db/contract-constants'
import '../../db/messages/mailbox-routing-page'
import '../../db/dispatch-row-writer'
import type { JournalMailObservation } from '../../../../native-chat/agent-session-journal/submissions/journal-mail-observation'
import { getQuestionTaker } from '../../db/messages/mail-taker'
import { settleStructuredMailAttempt } from './structured-mail-custody'
import { structuredMailMessage } from './structured-mail-source'
import { structuredMailWasDeliveredWhole } from './structured-mail-whole'

const SESSION = 'test-session'
const MAILBOX = `orca_session_id:${SESSION}`
const TEAM_CONTEXT =
  '<team_context coverage="seq 1..2" visible_events="2" policy="no silent omission">\n[1] message.posted · owner message:m1@1 :: {"text":"seed"}\n</team_context>'

function accepted(body: JournalMailObservation['body']): JournalMailObservation {
  return { epoch: 'epoch-1', state: { kind: 'accepted' }, body, withdrawal: 'unknown' }
}

function setup() {
  const db = new OrchestrationDb(':memory:')
  const admitted = db.botRequests.admitBotRequest({
    rootKey: 'team-context-whole-root',
    fromBotId: 'bot-a',
    toBotId: 'bot-b',
    purpose: 'question',
    depth: 1,
    record: JSON.stringify({ purpose: 'question' }),
    message: {
      id: 'msg-team-context-whole',
      from: 'orca_session_id:bot-a',
      to: MAILBOX,
      subject: 'Question?',
      body: 'What happened?',
      type: 'question',
      priority: 'normal'
    }
  })
  if (admitted.kind !== 'sent') {
    db.close()
    throw new Error('test mail was not admitted')
  }
  const message = admitted.message
  const attempt = {
    mailbox_handle: MAILBOX,
    message_id: message.id,
    session_id: SESSION,
    operation_id: 'mail-operation-1',
    minted_at_ms: 1
  }
  expect(db.structuredMailSends.reserveStructuredMailSend(attempt, undefined, true)).toBe(true)
  const built = structuredMailMessage({
    db,
    mailboxHandle: MAILBOX,
    dispatchId: null,
    message,
    cliCommand: 'orca',
    senderSnapshot: (party) => ({ name: party.address, agent: null }),
    followUp: undefined
  })
  if (built.body.kind !== 'message') {
    db.close()
    throw new Error('test mail did not produce a message card')
  }
  const plain = built.body
  const prefixed = {
    ...plain,
    blocks: [{ type: 'text' as const, text: TEAM_CONTEXT }, ...plain.blocks]
  }
  return { db, message, attempt, plain, prefixed }
}

it('accepts a whole mail card with the optional frozen team-context prefix', () => {
  const world = setup()
  try {
    expect(
      structuredMailWasDeliveredWhole(world.attempt, world.message, accepted(world.plain))
    ).toBe(true)
    expect(
      structuredMailWasDeliveredWhole(world.attempt, world.message, accepted(world.prefixed))
    ).toBe(true)
  } finally {
    world.db.close()
  }
})

it('marks the accepted prefixed mail read and records its session taker', () => {
  const world = setup()
  try {
    const decision = settleStructuredMailAttempt(
      world.db,
      world.attempt,
      accepted(world.prefixed),
      () => 'owed'
    )
    expect(decision).toEqual({
      outstanding: false,
      released: false,
      resend: false,
      renew: false,
      wake: false
    })
    const stored = world.db.inbox.getMessageById(world.message.id)
    expect(stored).toMatchObject({ read: 1 })
    expect(stored?.delivered_at).not.toBeNull()
    expect(getQuestionTaker(world.db, world.message.id)).toBe(`session:${SESSION}`)
    expect(world.db.structuredMailSends.getStructuredMailSend(MAILBOX, world.message.id)).toBeUndefined()
  } finally {
    world.db.close()
  }
})

it('still rejects extra or malformed blocks around the mail text', () => {
  const world = setup()
  try {
    const extra = {
      ...world.plain,
      blocks: [...world.plain.blocks, { type: 'text' as const, text: 'unexpected' }]
    }
    const unclosed = {
      ...world.plain,
      blocks: [
        { type: 'text' as const, text: '<team_context coverage="seq 1..2">unterminated' },
        ...world.plain.blocks
      ]
    }
    const twoPrefixes = {
      ...world.plain,
      blocks: [
        { type: 'text' as const, text: TEAM_CONTEXT },
        { type: 'text' as const, text: TEAM_CONTEXT },
        ...world.plain.blocks
      ]
    }
    for (const body of [extra, unclosed, twoPrefixes]) {
      expect(structuredMailWasDeliveredWhole(world.attempt, world.message, accepted(body))).toBe(
        false
      )
    }
  } finally {
    world.db.close()
  }
})
