import type { BotGroupMessage } from '../../../../shared/bots/groups/bot-group'
import { withBotGroupTurnAnswer } from '../../../../shared/bots/groups/bot-group'
import { readBotGroupDisplayTurn } from '../../../../shared/bots/groups/bot-group-turn-end'
import { desktopStructuredTranscript } from '../../runtime/native-chat/session-read/structured-agent-session-message-projection'
import { createNativeChatMessageListProjection } from '../native-chat/conversation/projection/native-chat-message-list-projection'
import type { BotGroupSession } from './groups/BotGroupSessionReader'
import {
  extractBotOutputFiles,
  resolveBotOutputFilesWithToolPaths,
  type BotOutputFile
} from './bot-output-files'

export type BotGroupPoolFile = BotOutputFile & {
  botId: string
  botName: string
  operationId: string
  messageId: string
  createdAt: number
}

/** Every file explicitly delivered in this group's Agent replies, newest first, with the member that delivered it. */
export function groupBotFilePool(
  messages: readonly BotGroupMessage[],
  sessions: ReadonlyMap<string, BotGroupSession>
): BotGroupPoolFile[] {
  const files = new Map<string, BotGroupPoolFile>()
  const project = createNativeChatMessageListProjection()
  for (const message of messages) {
    for (const saved of message.turns) {
      const session = sessions.get(saved.sessionId)
      const display = readBotGroupDisplayTurn(saved, session?.groupTurnItems)
      const items = display.journalItems
      const fallback = display.turn.reply ?? display.turn.answer ?? ''
      let extracted: BotOutputFile[] = []
      try {
        const projection = desktopStructuredTranscript.transcript(items)
        const projected = project(projection.messages, {
          items,
          submissions: session?.submissions ?? []
        })
        const projectedMessages = withBotGroupTurnAnswer(
          projected.conversation.filter((entry) => entry.role !== 'user'),
          {
            operationId: saved.operationId,
            answer: display.turn.answer,
            reply: display.turn.reply
          }
        )
        extracted = resolveBotOutputFilesWithToolPaths(
          extractBotOutputFiles(projectedMessages, fallback),
          projectedMessages
        )
      } catch {
        extracted = extractBotOutputFiles([], fallback)
      }
      for (const file of extracted) {
        const key = file.path.replace(/\\/g, '/').toLowerCase()
        files.delete(key)
        files.set(key, {
          ...file,
          botId: saved.botId,
          botName: saved.botName,
          operationId: saved.operationId,
          messageId: message.id,
          createdAt: message.createdAt
        })
      }
    }
  }
  return [...files.values()].reverse()
}
