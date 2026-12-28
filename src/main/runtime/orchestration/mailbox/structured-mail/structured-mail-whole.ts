import type { JournalMailObservation } from '../../../../native-chat/agent-session-journal/submissions/journal-mail-observation'
import type { StructuredMailSendRow } from '../../db/messages/structured-mail-send-store'
import type { MessageRow } from '../../db/orchestration-records'
import {
  orchestrationMailNotice,
  readAgentMessageSource
} from '../../../../../shared/agent-session/journal/agent-session-message-source'
import { botItemMailImageBlocks } from './bot-item-mail-images'

type Notice = NonNullable<ReturnType<typeof orchestrationMailNotice>>
type Member = Notice['messages'][number]
type Card = { mail: Notice | null; members: Map<string, Member | null> }
const cards = new WeakMap<object, Card>()

const TEAM_CONTEXT_PREFIX = '<team_context coverage='
const TEAM_CONTEXT_SUFFIX = '</team_context>'

/** A group mailbox body may lead with the frozen team-context block prepareGroupMailBody prepends. */
function isTeamContextBlock(block: unknown): block is { type: 'text'; text: string } {
  if (typeof block !== 'object' || block === null) {
    return false
  }
  if (!('type' in block) || block.type !== 'text' || !('text' in block)) {
    return false
  }
  return (
    typeof block.text === 'string' &&
    block.text.startsWith(TEAM_CONTEXT_PREFIX) &&
    block.text.trimEnd().endsWith(TEAM_CONTEXT_SUFFIX)
  )
}

/** A card's source and its members by id, parsed once per admitted body however many of its rows
 *  ask: every row of a card is settled against the same observed body. Null when an id repeats. */
function admittedCard(body: Extract<JournalMailObservation['body'], object>): Card {
  let card = cards.get(body)
  if (!card) {
    const mail = orchestrationMailNotice(readAgentMessageSource(body.from))
    const members = new Map<string, Member | null>()
    for (const member of mail?.messages ?? []) {
      members.set(member.messageId, members.has(member.messageId) ? null : member)
    }
    card = { mail, members }
    cards.set(body, card)
  }
  return card
}

/** Compare the admitted fields, never a newly rendered address or reply line. */
export function structuredMailWasDeliveredWhole(
  attempt: StructuredMailSendRow,
  message: MessageRow,
  observation: JournalMailObservation
): boolean {
  const { body } = observation
  if (
    observation.state.kind !== 'accepted' ||
    !body ||
    body.kind !== 'message' ||
    message.id !== attempt.message_id
  ) {
    return false
  }
  const { mail, members } = admittedCard(body)
  // Item mail's stored images follow its one text block, exactly as the mail source appends them.
  // A group mailbox body may prepend one frozen team-context block; mail content ranges stay relative
  // to the mail text block after it.
  const images = botItemMailImageBlocks(message)
  if (!mail || mail.mailbox !== attempt.mailbox_handle || !Array.isArray(body.blocks)) {
    return false
  }
  const mailBlockIndex = isTeamContextBlock(body.blocks[0]) ? 1 : 0
  if (
    body.blocks.length !== mailBlockIndex + 1 + images.length ||
    images.some((image, index) => {
      const sent = body.blocks[mailBlockIndex + 1 + index]
      return sent?.type !== 'image-ref' || sent.path !== image.path
    })
  ) {
    return false
  }
  const block = body.blocks[mailBlockIndex]
  if (block?.type !== 'text' || typeof block.text !== 'string') {
    return false
  }
  const member = members.get(attempt.message_id) ?? undefined
  const content = member?.content
  if (
    !member ||
    !content ||
    member.runId !== message.run_id ||
    member.from !== message.from_handle
  ) {
    return false
  }
  let end = 0
  const equal = (
    range: readonly [number, number] | undefined,
    value: string | null,
    required = false
  ) => {
    if (!required && !value) {
      return range === undefined
    }
    if (!range || !Array.isArray(range) || range.length !== 2) {
      return false
    }
    const [start, stop] = range
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(stop) ||
      start < end ||
      stop < start ||
      stop > block.text.length
    ) {
      return false
    }
    end = stop
    return block.text.slice(start, stop) === value
  }
  return (
    equal(content.subject, message.subject, true) &&
    equal(content.body, message.body) &&
    equal(content.payload, message.payload)
  )
}
