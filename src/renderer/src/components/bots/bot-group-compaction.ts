import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'

export type BotGroupCompactionEvent = {
  key: string
  /** Observable tool calls + reasoning rows before this provider notice in the same turn. */
  afterObservableSteps: number
  tokensBefore: number | null
  tokensAfter: number | null
  idle: boolean
}

/** Read only compaction notices the provider/journal actually emitted; never infer that compaction happened. */
export function readBotGroupCompactions(
  messages: readonly NativeChatMessage[]
): BotGroupCompactionEvent[] {
  const events: BotGroupCompactionEvent[] = []
  let steps = 0
  for (const message of messages) {
    if (
      message.role === 'reasoning' &&
      message.blocks.some((block) => block.type === 'text' && block.text.trim())
    ) {
      steps += 1
    }
    for (const [blockIndex, block] of message.blocks.entries()) {
      if (block.type === 'tool-call') {
        steps += 1
        continue
      }
      if (block.type !== 'text' || block.presentation !== 'compaction') continue
      events.push({
        key: `${message.id}:${blockIndex}`,
        afterObservableSteps: steps,
        tokensBefore: block.compaction?.tokensBefore ?? null,
        tokensAfter: block.compaction?.tokensAfter ?? null,
        idle: block.compaction?.idle === true
      })
    }
  }
  return events
}

export function compactionSizeText(
  event: Pick<BotGroupCompactionEvent, 'tokensBefore' | 'tokensAfter'>
): string | null {
  const format = (value: number): string => {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
    if (value >= 1000) return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`
    return String(value)
  }
  if (event.tokensBefore !== null && event.tokensAfter !== null) {
    return `${format(event.tokensBefore)} → ${format(event.tokensAfter)} tokens`
  }
  if (event.tokensBefore !== null) return `压缩前 ${format(event.tokensBefore)} tokens`
  if (event.tokensAfter !== null) return `压缩后 ${format(event.tokensAfter)} tokens`
  return null
}
