export const TEAM_LOCAL_PATH_PLACEHOLDER = '<local-path>'

const WORD_CHAR = /[\p{L}\p{N}_]/u
const ASCII_LETTER = /[A-Za-z]/
const SCHEME_CHAR = /[A-Za-z0-9+.-]/
const ROOT_NAME_CHAR = /[A-Za-z0-9]/
const ROOT_WORD_CONTINUATION = /[\p{L}\p{N}_.-]/u
const ROOT_DOT_CONTINUATION = /[\p{L}\p{N}_-]/u
const URL_STOP = /[\s<>"'\x60\u0000-\u001f\u007f]/
const WHITESPACE = /\s/u
const TRAILING_PUNCTUATION = /^[.,;:!?，。；：！？、…]$/u
const TRAILING_PUNCTUATION_RUN = /[.,;:!?，。；：！？、…]+$/u
const HEADER_VALUE_CHAR = /[A-Za-z0-9._-]/
const EXTENSION_END = /\.[A-Za-z0-9]{1,12}$/u
const FILE_NAME_SEGMENT = /^[^\s/\\()[\]{}<>"'\x60|*:]+\.[A-Za-z0-9]{1,12}$/u
const HARD_BARE_STOP = new Set('"\'\x60<>|*[]，。；：！？、…）】》」』］｝'.split(''))
const POSIX_ROOTS = new Set([
  'users',
  'home',
  'root',
  'tmp',
  'private',
  'var',
  'opt',
  'srv',
  'mnt',
  'media',
  'volumes',
  'cygdrive',
  'applications',
  'library',
  'usr',
  'etc',
  'bin',
  'sbin',
  'lib',
  'lib32',
  'lib64',
  'libx32',
  'boot',
  'dev',
  'proc',
  'sys',
  'run',
  'workspace',
  'workspaces',
  'projects',
  'repos',
  'data',
  'nix'
])

function isSlash(char: string | undefined): boolean {
  return char === '/' || char === '\\'
}

function trimTokenEnd(text: string, start: number, rawEnd: number): number {
  let end = rawEnd
  while (end > start) {
    const char = text[end - 1]!
    if (!WHITESPACE.test(char) && !TRAILING_PUNCTUATION.test(char)) break
    end -= 1
  }
  return end
}

function wrappingCloseIndex(text: string, start: number): number | undefined {
  const previous = text[start - 1]
  const close =
    previous === '"' || previous === '\x60'
      ? previous
      : previous === '<'
        ? '>'
        : previous === "'"
          ? "'"
          : undefined
  if (close === undefined) return undefined
  for (let index = start; index < text.length; index++) {
    const char = text[index]!
    if (char === '\n' || char === '\r') return undefined
    if (char !== close) continue
    if (close === "'" && index + 1 < text.length && WORD_CHAR.test(text[index + 1]!)) continue
    return index
  }
  return undefined
}

function continuationAfterSpace(
  text: string,
  start: number,
  spaceIndex: number
): number | undefined {
  let index = spaceIndex
  while (text[index] === ' ') index += 1
  if (index >= text.length) return undefined
  const chunkStart = index
  let extensionCandidate = false
  for (let chunks = 0; chunks < 16 && index < text.length; chunks++) {
    const begin = index
    while (index < text.length && text[index] !== ')') {
      const char = text[index]!
      if (WHITESPACE.test(char) || HARD_BARE_STOP.has(char)) break
      index += 1
    }
    const raw = text.slice(begin, index)
    const chunk = raw.replace(TRAILING_PUNCTUATION_RUN, '')
    if (!chunk) return undefined
    if (/^[\\/~$%]/.test(chunk) || /^[A-Za-z]:[\\/]/.test(chunk)) return undefined
    if (/[\\/]/.test(chunk)) return chunkStart
    extensionCandidate = FILE_NAME_SEGMENT.test(chunk)
    if (chunk.length !== raw.length) break
    while (text[index] === ' ') index += 1
  }
  const previousSegment = text.slice(start, spaceIndex).split(/[\\/]/).at(-1) ?? ''
  if (!EXTENSION_END.test(previousSegment) && extensionCandidate) return chunkStart
  return undefined
}

function scanBareTokenEnd(text: string, start: number): number {
  let index = start
  let parentheses = 0
  while (index < text.length) {
    const char = text[index]!
    if (char === '(') {
      parentheses += 1
      index += 1
      continue
    }
    if (char === ')') {
      if (parentheses === 0) break
      parentheses -= 1
      index += 1
      continue
    }
    if (char === ' ') {
      const next = continuationAfterSpace(text, start, index)
      if (next === undefined) break
      index = next
      continue
    }
    if (WHITESPACE.test(char) || HARD_BARE_STOP.has(char)) break
    index += 1
  }
  return trimTokenEnd(text, start, index)
}

function scanLocalToken(text: string, start: number): number | undefined {
  const close = wrappingCloseIndex(text, start)
  const end = close === undefined ? scanBareTokenEnd(text, start) : trimTokenEnd(text, start, close)
  return end > start ? end : undefined
}

function remoteUrlEnd(text: string, start: number): number | undefined {
  if (start > 0 && SCHEME_CHAR.test(text[start - 1]!)) return undefined
  let colon = start + 1
  while (colon < text.length && colon - start <= 32 && /[A-Za-z0-9+.-]/.test(text[colon]!)) {
    colon += 1
  }
  if (
    colon - start < 2 ||
    text[colon] !== ':' ||
    text[colon + 1] !== '/' ||
    text[colon + 2] !== '/'
  ) {
    return undefined
  }
  if (text.slice(start, colon).toLowerCase() === 'file') return undefined
  let end = colon + 3
  while (end < text.length && !URL_STOP.test(text[end]!)) end += 1
  return end
}

function fileUriStart(text: string, start: number): boolean {
  if (start > 0 && SCHEME_CHAR.test(text[start - 1]!)) return false
  return text.slice(start, start + 5).toLowerCase() === 'file:' && isSlash(text[start + 5])
}

function isGitBashUserStart(text: string, start: number): boolean {
  if (!ASCII_LETTER.test(text[start + 1]!) || text[start + 2] !== '/') return false
  if (text.slice(start + 3, start + 8).toLowerCase() !== 'users') return false
  return isRootBoundary(text, start + 8)
}

function isRootBoundary(text: string, index: number): boolean {
  if (index >= text.length) return true
  const char = text[index]!
  if (isSlash(char)) return true
  if (!ROOT_WORD_CONTINUATION.test(char)) return true
  return char === '.' && (index + 1 >= text.length || !ROOT_DOT_CONTINUATION.test(text[index + 1]!))
}

function isPosixPathStart(text: string, start: number): boolean {
  if (text[start] !== '/') return false
  const previous = start > 0 ? text[start - 1]! : undefined
  if (
    previous !== undefined &&
    (WORD_CHAR.test(previous) ||
      previous === '.' ||
      previous === '~' ||
      previous === '/' ||
      previous === '\\' ||
      previous === '<' ||
      previous === '}' ||
      previous === '%' ||
      previous === '$')
  ) {
    return false
  }
  if (isGitBashUserStart(text, start)) return true
  let index = start + 1
  while (index < text.length && ROOT_NAME_CHAR.test(text[index]!)) index += 1
  return POSIX_ROOTS.has(text.slice(start + 1, index).toLowerCase()) && isRootBoundary(text, index)
}

function isUncStart(text: string, start: number): boolean {
  if (start > 0 && (WORD_CHAR.test(text[start - 1]!) || text[start - 1] === '\\')) return false
  let index = start
  while (text[index] === '\\') index += 1
  const slashes = index - start
  if (slashes < 2 || slashes > 8) return false
  if (text[index] === '?' || text[index] === '.') {
    index += 1
    const separator = index
    while (isSlash(text[index])) index += 1
    return (
      index > separator &&
      ASCII_LETTER.test(text[index] ?? '') &&
      text[index + 1] === ':' &&
      isSlash(text[index + 2])
    )
  }
  const hostStart = index
  while (index < text.length && !/[\\/\s"'\x60<>|?*]/u.test(text[index]!)) index += 1
  if (index === hostStart || !isSlash(text[index])) return false
  if (!/^[A-Za-z0-9][A-Za-z0-9._$-]*$/u.test(text.slice(hostStart, index))) return false
  while (isSlash(text[index])) index += 1
  return index < text.length && !/[\\/\s"'\x60<>|]/u.test(text[index]!)
}

function isTildePathStart(text: string, start: number): boolean {
  if (text[start] !== '~') return false
  const previous = start > 0 ? text[start - 1]! : undefined
  if (previous !== undefined && (WORD_CHAR.test(previous) || previous === '~')) return false
  let index = start + 1
  while (index < text.length && HEADER_VALUE_CHAR.test(text[index]!)) index += 1
  return isSlash(text[index])
}

function isDollarLocalPathStart(text: string, start: number): boolean {
  if (text[start] !== '$') return false
  const previous = start > 0 ? text[start - 1]! : undefined
  if (previous !== undefined && (WORD_CHAR.test(previous) || previous === '$')) return false
  for (const prefix of ['$HOME', '${HOME}']) {
    if (text.startsWith(prefix, start) && isSlash(text[start + prefix.length])) return true
  }
  if (text.slice(start, start + 5).toLowerCase() !== '$env:') return false
  let index = start + 5
  if (!/[A-Za-z_]/u.test(text[index] ?? '')) return false
  while (index < text.length && /[A-Za-z0-9_()]/u.test(text[index]!)) index += 1
  return isSlash(text[index])
}

function isPercentEnvPathStart(text: string, start: number): boolean {
  if (text[start] !== '%') return false
  const previous = start > 0 ? text[start - 1]! : undefined
  if (previous !== undefined && (WORD_CHAR.test(previous) || previous === '%')) return false
  const close = text.indexOf('%', start + 1)
  if (close <= start + 1 || close - start > 65) return false
  if (!/^[A-Za-z_][A-Za-z0-9_()]*$/.test(text.slice(start + 1, close))) return false
  return isSlash(text[close + 1])
}

function isLocalPathPrefixAt(text: string, start: number): boolean {
  const char = text[start]
  if (char === undefined) return false
  if ((char === 'f' || char === 'F') && fileUriStart(text, start)) return true
  if (
    ASCII_LETTER.test(char) &&
    text[start + 1] === ':' &&
    isSlash(text[start + 2]) &&
    (start === 0 || !WORD_CHAR.test(text[start - 1]!))
  ) {
    return true
  }
  if (char === '\\') return isUncStart(text, start)
  if (char === '/') return isPosixPathStart(text, start)
  if (char === '~') return isTildePathStart(text, start)
  if (char === '$') return isDollarLocalPathStart(text, start)
  if (char === '%') return isPercentEnvPathStart(text, start)
  return false
}

function redactTeamText(text: string): string {
  let output = ''
  let copied = 0
  let index = 0
  while (index < text.length) {
    const char = text[index]!
    if (ASCII_LETTER.test(char)) {
      const remoteEnd = remoteUrlEnd(text, index)
      if (remoteEnd !== undefined) {
        index = remoteEnd
        continue
      }
    }
    if (isLocalPathPrefixAt(text, index)) {
      const localEnd = scanLocalToken(text, index)
      if (localEnd !== undefined) {
        output += text.slice(copied, index) + TEAM_LOCAL_PATH_PLACEHOLDER
        copied = localEnd
        index = localEnd
        continue
      }
    }
    index += 1
  }
  return copied === 0 ? text : output + text.slice(copied)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object'
}

function redactJsonValue(value: unknown): unknown {
  if (typeof value === 'string') return redactTeamText(value)
  if (Array.isArray(value)) return value.map(redactJsonValue)
  if (!isRecord(value)) return value
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return value
  return Object.fromEntries(
    Object.keys(value).map((key) => [key, redactJsonValue(value[key])] as const)
  )
}

/** Recursively masks local absolute paths in JSON-like values without changing keys, scalars or input. */
export function redactTeamPaths<T>(value: T): T
export function redactTeamPaths(value: unknown): unknown
export function redactTeamPaths(value: unknown): unknown {
  return redactJsonValue(value)
}
