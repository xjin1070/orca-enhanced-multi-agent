import type { BotGroupMessage } from '../../../../shared/bots/groups/bot-group'

type FilterableRoomRow = BotGroupMessage & { detached?: true }

/**
 * Keep only one Bot's outputs for the group-chat output filter.
 * A Bot's reply may be a turn attached to a person's or another Bot's post: that turn is kept
 * as a detached row so the other author's prose is not shown in the single-Bot view.
 * Bot-authored lines stay as text-only rows when the selected Bot wrote them.
 */
export function filterBotGroupOutputs<T extends FilterableRoomRow>(
  messages: readonly T[],
  botId: string | null
): readonly T[] {
  if (botId === null) return messages
  const visible: T[] = []
  for (const message of messages) {
    const authored = message.author.kind === 'bot' && message.author.id === botId
    const turns = message.turns.filter((turn) => turn.botId === botId)
    if (authored) {
      visible.push(turns.length === message.turns.length ? message : ({ ...message, turns } as T))
    } else if (turns.length > 0) {
      visible.push({
        ...message,
        turns,
        detached: true,
        ...(message.remoteAsks?.length ? { remoteAsks: [] } : {})
      } as T)
    }
  }
  return visible
}

/** Number of rendered turns for a Bot in the room, matching what the single-Bot view shows. */
export function botGroupOutputCount(messages: readonly FilterableRoomRow[], botId: string): number {
  let count = 0
  for (const message of messages) {
    count += message.turns.filter((turn) => turn.botId === botId).length
    if (message.author.kind === 'bot' && message.author.id === botId && message.turns.length === 0)
      count += 1
  }
  return count
}
