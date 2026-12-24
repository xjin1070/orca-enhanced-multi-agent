import type { NativeChatBlock } from '../../../../shared/native-chat/native-chat-types'

export type BotGroupOutputSummary = {
  /** One-line plain-text preview, capped for the collapsed card. */
  preview: string
  /** Visible characters after markdown decoration is removed. */
  chars: number
  images: number
  tools: number
  /** Delivered files mentioned by the reply, when computed by the turn. */
  files?: number
}

type OutputMessage = { role: string; blocks: readonly NativeChatBlock[] }

function plainText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-zA-Z0-9_-]*/g, ''))
    .replace(/[`*_>#~|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Summarize a Bot turn for its collapsed card. Full content stays in the native transcript when expanded. */
export function summarizeBotGroupOutput(
  messages: readonly OutputMessage[],
  fallbackReply = '',
  previewLimit = 160
): BotGroupOutputSummary {
  const parts: string[] = []
  let images = 0
  let tools = 0
  for (const message of messages) {
    for (const block of message.blocks) {
      if (block.type === 'image-ref') images += 1
      if (block.type === 'tool-call') tools += 1
      if (message.role === 'assistant' && block.type === 'text' && block.text.trim()) {
        parts.push(block.text)
      }
    }
  }
  const raw = parts.join('\n').trim() || fallbackReply.trim()
  const plain = plainText(raw)
  const limit = Math.max(1, previewLimit)
  const preview = plain
    ? plain.length > limit
      ? `${plain.slice(0, limit - 1)}…`
      : plain
    : images > 0
      ? '（图片输出）'
      : tools > 0
        ? '（工具执行输出）'
        : '（无文本摘要）'
  return { preview, chars: plain.length, images, tools }
}
