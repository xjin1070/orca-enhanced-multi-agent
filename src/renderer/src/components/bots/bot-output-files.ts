import type { NativeChatBlock } from '../../../../shared/native-chat/native-chat-types'

export type BotOutputFile = { path: string; name: string }

type OutputMessage = { role: string; blocks: readonly NativeChatBlock[] }

const EXTENSIONS =
  'pdf|docx?|xlsx?|pptx?|md|txt|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|tex|rtf|odt|ods|odp|epub|png|jpe?g|gif|webp|bmp|svg|mp4|mov|mkv|avi|webm|mp3|wav|ogg|m4a|flac|zip|rar|7z|tar|gz|tgz|py|ts|tsx|js|jsx|mjs|cjs|html?|css|scss|less|vue|svelte|java|kt|c|cc|cpp|h|hpp|cs|go|rs|rb|php|sh|ps1|bat|cmd|sql|db|sqlite|parquet|ipynb|drawio|vsdx|onnx|bin|exe|msi|apk|ipa'
const FILE_END = new RegExp(`\\.(?:${EXTENSIONS})$`, 'i')

function trimEnd(raw: string): string {
  return raw.trim().replace(/[.,;，。；、）)\]]+$/u, '')
}

function fromHref(raw: string): string | null {
  let target = raw.trim().replace(/^<|>$/g, '')
  if (/^file:\/\//i.test(target)) {
    try {
      const url = new URL(target)
      target = decodeURIComponent(url.pathname)
      if (/^\/[A-Za-z]:/.test(target)) target = target.slice(1).replace(/\//g, '\\')
    } catch {
      return null
    }
  }
  target = trimEnd(target)
  if (!target || (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[A-Za-z]:[\\/]/.test(target)))
    return null
  if (!FILE_END.test(target)) return null
  if (/^\.[A-Za-z0-9]{1,8}$/.test(nameOf(target))) return null
  return target
}

function fromPlain(raw: string): string | null {
  const target = trimEnd(raw)
  if (!/^(?:[A-Za-z]:[\\/]|\/|\\\\|\.{1,2}[\\/])/.test(target)) return null
  if (!FILE_END.test(target)) return null
  return target
}

function nameOf(path: string): string {
  const clean = path.replace(/[\\/]+$/, '')
  return clean.split(/[\\/]/).pop() || clean
}

/**
 * Files a Bot explicitly delivered in its assistant prose of this turn, in first-mentioned order.
 * Recognizes markdown links/file URLs, inline code paths and absolute Windows/Unix paths. It does
 * not scan tool-call payloads, so scratch commands do not turn into attachment cards.
 */
export function extractBotOutputFiles(
  messages: readonly OutputMessage[],
  fallbackReply = ''
): BotOutputFile[] {
  const texts: string[] = []
  for (const message of messages) {
    if (message.role !== 'assistant') continue
    for (const block of message.blocks) {
      if (block.type === 'text' && block.text.trim()) texts.push(block.text)
    }
  }
  if (texts.length === 0 && fallbackReply.trim()) texts.push(fallbackReply)
  const files: BotOutputFile[] = []
  const seen = new Set<string>()
  const add = (candidate: string | null): void => {
    if (!candidate) return
    const key = candidate.replace(/\\/g, '/').toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    files.push({ path: candidate, name: nameOf(candidate) })
  }
  for (const text of texts) {
    const candidates: { index: number; path: string | null }[] = []
    for (const match of text.matchAll(/!?\[[^\]]*\]\(([^)\n]+)\)/g)) {
      candidates.push({ index: match.index ?? 0, path: fromHref(match[1] ?? '') })
    }
    for (const match of text.matchAll(/`([^`\n]+)`/g)) {
      candidates.push({ index: match.index ?? 0, path: fromHref(match[1] ?? '') })
    }
    const blank = (value: string) => ' '.repeat(value.length)
    const plainText = text
      .replace(/!?\[[^\]]*\]\([^)\n]+\)/g, blank)
      .replace(/file:\/\/[^\s`]+/gi, blank)
    const windows = new RegExp(
      `(?<![A-Za-z0-9_+.-])[A-Za-z]:[\\\\/][^\\r\\n\`\"<>|?*]+?\\.(?:${EXTENSIONS})(?![A-Za-z0-9_])`,
      'gi'
    )
    for (const match of plainText.matchAll(windows)) {
      candidates.push({ index: match.index ?? 0, path: fromPlain(match[0]) })
    }
    const posix = new RegExp(
      `(?:^|\\s)(/(?:[^\\s\`\"'<>()]+/)*[^\\s\`\"'<>()]+\\.(?:${EXTENSIONS}))(?![A-Za-z0-9_])`,
      'g'
    )
    for (const match of plainText.matchAll(posix)) {
      const captured = match[1] ?? ''
      candidates.push({
        index: (match.index ?? 0) + match[0].indexOf(captured),
        path: fromPlain(captured)
      })
    }
    candidates.sort((left, right) => left.index - right.index)
    for (const candidate of candidates) add(candidate.path)
  }
  return files
}

/** Path-bearing strings from this turn's tool inputs/results and user hints. Never private reasoning. */
export function extractBotOutputFileHints(messages: readonly OutputMessage[]): string[] {
  const hints: string[] = []
  const seen = new Set<string>()
  const push = (raw: string): void => {
    const trimmed = raw.trim()
    if (trimmed.length < 3 || hints.length >= 300) return
    const values =
      trimmed.length <= 4000
        ? [trimmed]
        : [
            ...trimmed.matchAll(/[A-Za-z]:[\\/][^\r\n"'<>|?*`]{1,3800}|\/[^\s"'<>|?*`]{1,1000}/g)
          ].map((match) => match[0])
    for (const value of values) {
      if (!/[A-Za-z]:[\\/]|\//.test(value) || seen.has(value)) continue
      seen.add(value)
      hints.push(value)
      if (hints.length >= 300) return
    }
  }
  const walk = (value: unknown, depth: number): void => {
    if (depth > 5 || hints.length >= 300) return
    if (typeof value === 'string') {
      push(value)
      return
    }
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 80)) walk(item, depth + 1)
      return
    }
    if (value && typeof value === 'object') {
      for (const item of Object.values(value).slice(0, 80)) walk(item, depth + 1)
    }
  }
  for (const message of messages) {
    if (message.role === 'reasoning') continue
    for (const block of message.blocks) {
      if (block.type === 'tool-call') walk(block.input, 0)
      else if (block.type === 'tool-result') push(block.output)
      else if (block.type === 'text' && (message.role === 'user' || message.role === 'tool'))
        push(block.text)
    }
  }
  return hints
}
