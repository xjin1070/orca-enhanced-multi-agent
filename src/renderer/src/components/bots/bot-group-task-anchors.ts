import type { BotGroupMessage } from '../../../../shared/bots/groups/bot-group'
import {
  botGroupTurnHasSavedEnd,
  readBotGroupDisplayTurn
} from '../../../../shared/bots/groups/bot-group-turn-end'
import type { BotGroupSession } from './groups/BotGroupSessionReader'

export type BotGroupTaskAnchor = {
  operationId: string
  messageId: string
  botId: string
  botName: string
  working: boolean
}

/** Chronological Agent task turns in the visible room timeline, including settled and live work. */
export function botGroupTaskAnchors(
  messages: readonly BotGroupMessage[],
  sessions: ReadonlyMap<string, BotGroupSession>
): BotGroupTaskAnchor[] {
  const anchors: BotGroupTaskAnchor[] = []
  for (const message of messages) {
    for (const saved of message.turns) {
      const session = sessions.get(saved.sessionId)
      const display = readBotGroupDisplayTurn(saved, session?.groupTurnItems)
      const canonical = display.journalItems.find((item) => item.body.kind === 'turn')
      const lifecycle = canonical?.body.kind === 'turn' ? canonical.body : null
      const working =
        !botGroupTurnHasSavedEnd(display.turn) && !saved.revoked && lifecycle?.state === 'running'
      anchors.push({
        operationId: saved.operationId,
        messageId: message.id,
        botId: saved.botId,
        botName: saved.botName,
        working
      })
    }
  }
  return anchors
}

/** The newest still-running Agent task; settled tasks are never navigation targets. */
export function latestBotGroupTaskAnchor(
  anchors: readonly BotGroupTaskAnchor[]
): BotGroupTaskAnchor | undefined {
  for (let index = anchors.length - 1; index >= 0; index -= 1) {
    const anchor = anchors[index]
    if (anchor?.working) return anchor
  }
  return undefined
}
