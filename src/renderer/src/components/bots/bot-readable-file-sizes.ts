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

const RAW_BYTE_CELL = /^(\d{1,3}(?:,\d{3})+|\d+)\s*(?:bytes?|Bytes?|B)$/
const RAW_BYTE_INLINE = /(?<![\w.])(\d{1,3}(?:,\d{3})+|\d+)\s+(bytes?|Bytes?|B)\b/g

function readableBytes(digits: string): string | null {
  const bytes = Number(digits.replaceAll(',', ''))
  if (!Number.isSafeInteger(bytes)) return null
  return formatFileSize(bytes)
}

function readableSizeCell(cell: string): string {
  const trimmed = cell.trim()
  const match = RAW_BYTE_CELL.exec(trimmed)
  if (!match) return cell
  const readable = readableBytes(match[1]!)
  return readable === null ? cell : cell.replace(trimmed, readable)
}

/**
 * Display-only formatting for raw byte counts in Bot markdown: table cells, bullet lists and prose.
 * Complete byte quantities such as `56,811,182 B` or `56,811,182 bytes` become 54.18 MB; other
 * units, ordinary prose and fenced code examples stay verbatim. Original Bot output is never rewritten.
 */
export function humanizeByteSizes(markdown: string): string {
  if (!markdown.includes('B') && !markdown.includes('byte') && !markdown.includes('Byte'))
    return markdown
  let changed = false
  let fence: '```' | '~~~' | null = null
  const lines = markdown.split('\n').map((line) => {
    const trimmedStart = line.trimStart()
    if (trimmedStart.startsWith('```') || trimmedStart.startsWith('~~~')) {
      const marker = trimmedStart.startsWith('```') ? '```' : '~~~'
      fence = fence === marker ? null : (fence ?? marker)
      return line
    }
    if (fence !== null) return line
    let next = line
    if (next.includes('|')) {
      const cells = next.split('|')
      let rowChanged = false
      const formatted = cells.map((cell) => {
        const readable = readableSizeCell(cell)
        if (readable !== cell) rowChanged = true
        return readable
      })
      if (rowChanged) next = formatted.join('|')
    }
    next = next.replace(RAW_BYTE_INLINE, (whole, digits: string) => {
      const readable = readableBytes(digits)
      return readable === null ? whole : readable
    })
    if (next !== line) changed = true
    return next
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
      const text = humanizeByteSizes(block.text)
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
