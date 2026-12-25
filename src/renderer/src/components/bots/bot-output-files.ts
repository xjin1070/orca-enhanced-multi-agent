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

const normalizeOutputPath = (value: string): string =>
  value
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .toLowerCase()
const OUTPUT_TOOL_DRIVE_PATH_RE = new RegExp(
  `(?<![A-Za-z0-9_+.-])[A-Za-z]:[\\\\/][^\\r\\n"'<>|?*\`]*?\\.(?:${EXTENSIONS})(?![A-Za-z0-9_])`,
  'gi'
)
const OUTPUT_TOOL_POSIX_PATH_RE = new RegExp(
  `(?:^|[\\s"'(=])((?:\\/[^\\s"'<>|?*\`]+)+\\.(?:${EXTENSIONS})(?![A-Za-z0-9_]))`,
  'g'
)
const windowsRendererHost =
  typeof navigator !== 'undefined' && /win/i.test(navigator.platform || navigator.userAgent || '')

/** Absolute file paths explicitly present in tool-call inputs/results of this turn. Bounded; never reads reasoning. */
function collectToolOutputPaths(messages: readonly OutputMessage[]): string[] {
  const paths: string[] = []
  const seen = new Set<string>()
  const addText = (raw: string): void => {
    if (raw.length < 4 || paths.length >= 800) return
    const text = raw.length <= 8000 ? raw : raw.slice(0, 8000)
    const matches = [...text.matchAll(OUTPUT_TOOL_DRIVE_PATH_RE)].map((match) => match[0])
    // POSIX paths are local only on a non-Windows host; URL routes like GET /downloads/x.exe must never become files.
    if (!windowsRendererHost)
      for (const match of text.matchAll(OUTPUT_TOOL_POSIX_PATH_RE)) matches.push(match[1] ?? '')
    for (const match of matches) {
      const path = trimEnd(match)
      const key = normalizeOutputPath(path)
      if (!FILE_END.test(path) || seen.has(key)) continue
      seen.add(key)
      paths.push(path)
      if (paths.length >= 800) return
    }
  }
  const walk = (value: unknown, depth: number): void => {
    if (depth > 4 || paths.length >= 800) return
    if (typeof value === 'string') {
      addText(value)
      return
    }
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 40)) walk(item, depth + 1)
      return
    }
    if (value && typeof value === 'object') {
      for (const item of Object.values(value).slice(0, 40)) walk(item, depth + 1)
    }
  }
  for (const message of messages) {
    if (message.role === 'reasoning') continue
    for (const block of message.blocks) {
      if (block.type === 'tool-call') walk(block.input, 0)
      else if (block.type === 'tool-result' && block.output.length <= 8000) addText(block.output)
      else if (block.type === 'text' && message.role === 'user' && block.text.length <= 8000)
        addText(block.text)
    }
  }
  return paths
}

/** Pure renderer-side resolution: relative prose names are replaced by absolute paths actually present in this
 *  turn's tool inputs/results. Unmatched hypothetical names are omitted. No filesystem or runtime RPC here. */
export function resolveBotOutputFilesWithToolPaths(
  files: readonly BotOutputFile[],
  messages: readonly OutputMessage[]
): BotOutputFile[] {
  const toolPaths = collectToolOutputPaths(messages)
  const resolved: BotOutputFile[] = []
  const seen = new Set<string>()
  const add = (file: BotOutputFile): void => {
    const key = normalizeOutputPath(file.path)
    if (seen.has(key)) return
    seen.add(key)
    resolved.push(file)
  }
  for (const file of files) {
    const normalized = file.path.replace(/\\/g, '/').replace(/^\.\//, '')
    if (/^(?:[A-Za-z]:\/|\/)/.test(normalized)) {
      add(file)
      continue
    }
    const suffix = normalized.toLowerCase()
    let matched: string | undefined
    for (const candidate of toolPaths) {
      const path = candidate.replace(/\\/g, '/').toLowerCase()
      if (path === suffix || path.endsWith(`/${suffix}`)) matched = candidate
    }
    if (matched) add({ path: matched, name: nameOf(matched) })
  }
  return resolved
}
