import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'] as const

/** Format an integer byte count using binary units and at most two decimals (54.18 MB, 5.81 KB). */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ''
  if (bytes < 1024) return `${Math.round(bytes)} B`
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  const rounded = value.toFixed(2).replace(/\.?0+$/, '')
  return `${rounded} ${UNITS[unit]}`
}

const RAW_BYTE_CELL = /^(\d{1,3}(?:,\d{3})+|\d+)\s*(?:bytes?|B)$/i

function readableSizeCell(cell: string): string | null {
  const trimmed = cell.trim()
  const match = RAW_BYTE_CELL.exec(trimmed)
  if (!match) return null
  const bytes = Number(match[1]!.replaceAll(',', ''))
  if (!Number.isSafeInteger(bytes)) return null
  return cell.replace(trimmed, formatFileSize(bytes))
}

/**
 * Display-only formatting for markdown tables that report file sizes in raw bytes.
 * Only complete table cells such as `56,811,182 B` or `56,811,182 bytes` change; prose, other
 * units, paths and fenced code examples stay verbatim. Original Bot output is never rewritten.
 */
export function humanizeByteSizeTables(markdown: string): string {
  if (!markdown.includes('|') || !/\b(?:bytes?|B)\b/i.test(markdown)) return markdown
  let changed = false
  let fence: '```' | '~~~' | null = null
  const lines = markdown.split('\n').map((line) => {
    const trimmed = line.trimStart()
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const marker = trimmed.startsWith('```') ? '```' : '~~~'
      fence = fence === marker ? null : (fence ?? marker)
      return line
    }
    if (fence !== null || !line.includes('|')) return line
    const cells = line.split('|')
    let rowChanged = false
    const next = cells.map((cell) => {
      const readable = readableSizeCell(cell)
      if (readable === null) return cell
      rowChanged = true
      return readable
    })
    if (!rowChanged) return line
    changed = true
    return next.join('|')
  })
  return changed ? lines.join('\n') : markdown
}

/** Apply readable file sizes only to assistant prose blocks; reasoning, tool rows and stored data stay untouched. */
export function humanizeBotFileSizeMessages(
  messages: readonly NativeChatMessage[]
): readonly NativeChatMessage[] {
  let anyChanged = false
  const next = messages.map((message) => {
    if (message.role !== 'assistant') return message
    let messageChanged = false
    const blocks = message.blocks.map((block) => {
      if (block.type !== 'text') return block
      const text = humanizeByteSizeTables(block.text)
      if (text === block.text) return block
      messageChanged = true
      return { ...block, text }
    })
    if (!messageChanged) return message
    anyChanged = true
    return { ...message, blocks }
  })
  return anyChanged ? next : messages
}
