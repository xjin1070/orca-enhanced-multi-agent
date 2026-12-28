import type { BotGroupMessage } from '../../../../shared/bots/groups/bot-group'

export type BotGroupLeadSummary = {
  operationId: string
  botId: string
  botName: string
  text: string
}

/** The lead Agent's latest settled reply for the newest person post in this room timeline. */
export function latestBotGroupLeadSummary(
  messages: readonly BotGroupMessage[],
  leadBotId: string | null | undefined
): BotGroupLeadSummary | undefined {
  if (!leadBotId) return undefined
  let roundStart = 0
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.author.kind === 'owner') {
      roundStart = index
      break
    }
  }
  for (let index = messages.length - 1; index >= roundStart; index -= 1) {
    const message = messages[index]
    if (!message) continue
    for (let turnIndex = message.turns.length - 1; turnIndex >= 0; turnIndex -= 1) {
      const turn = message.turns[turnIndex]
      if (!turn || turn.botId !== leadBotId || turn.revoked) continue
      if (typeof turn.reply !== 'string' || turn.reply.trim() === '') continue
      return {
        operationId: turn.operationId,
        botId: turn.botId,
        botName: turn.botName,
        text: turn.reply
      }
    }
  }
  return undefined
}
