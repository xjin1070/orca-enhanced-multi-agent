export const PROMPT_SHELF_STORAGE_KEY = 'orca.promptShelf.v1'
export const PROMPT_SHELF_VERSION = 1
export const PROMPT_SHELF_LIMITS = { title: 60, content: 8000, tags: 5, tagLength: 16 } as const

export type PromptSnippet = {
  id: string
  title: string
  content: string
  tags: string[]
  pinned: boolean
  createdAt: number
  updatedAt: number
}

export type PromptSnippetInput = Pick<PromptSnippet, 'title' | 'content' | 'tags' | 'pinned'>

type PromptStorage = Pick<Storage, 'getItem' | 'setItem'>

const SEEDS: readonly PromptSnippetInput[] = [
  {
    title: '继续上次进度',
    content:
      '继续上次的进度。先简要复述已经完成的部分和当前阻塞点，然后直接接着做，不要重复已完成的工作。',
    tags: ['协作'],
    pinned: false
  },
  {
    title: '代码审查',
    content:
      '请审查当前改动，优先找正确性、回归风险和缺失的测试。按严重程度列出问题，附文件与行号；没有发现的问题不要凑数。',
    tags: ['代码'],
    pinned: false
  },
  {
    title: '先给方案',
    content: '动手之前先给我 2–3 个可行方案，说明取舍和风险，并推荐一个；等我确认后再改代码。',
    tags: ['思考'],
    pinned: false
  },
  {
    title: '精简回答',
    content: '用简洁的中文回答，先给结论，再给必要步骤。不要重复我已经知道的内容。',
    tags: ['表达'],
    pinned: false
  }
]

function uid(): string {
  return `ps-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

export function normalizePromptTags(raw: readonly string[]): string[] {
  const seen = new Set<string>()
  const tags: string[] = []
  for (const item of raw) {
    const tag = String(item).trim().replace(/^#+/, '').slice(0, PROMPT_SHELF_LIMITS.tagLength)
    if (!tag || seen.has(tag)) {
      continue
    }
    seen.add(tag)
    tags.push(tag)
    if (tags.length >= PROMPT_SHELF_LIMITS.tags) {
      break
    }
  }
  return tags
}

export function parsePromptTags(input: string): string[] {
  return normalizePromptTags(input.split(/[,，\n]+/))
}

export function createPromptSnippet(input: PromptSnippetInput, now = Date.now()): PromptSnippet {
  const title = input.title.trim().slice(0, PROMPT_SHELF_LIMITS.title)
  const content = input.content.trim().slice(0, PROMPT_SHELF_LIMITS.content)
  if (!title || !content) {
    throw new Error('Prompt title and content are required')
  }
  return {
    id: uid(),
    title,
    content,
    tags: normalizePromptTags(input.tags),
    pinned: Boolean(input.pinned),
    createdAt: now,
    updatedAt: now
  }
}

function seededSnippets(now = Date.now()): PromptSnippet[] {
  return SEEDS.map((seed, index) => ({
    id: `ps-seed-${index + 1}`,
    ...seed,
    tags: [...seed.tags],
    createdAt: now + index,
    updatedAt: now + index
  }))
}

function normalizeStoredSnippet(raw: unknown, now: number): PromptSnippet | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const value = raw as Record<string, unknown>
  if (typeof value.title !== 'string' || typeof value.content !== 'string') {
    return null
  }
  const title = value.title.trim().slice(0, PROMPT_SHELF_LIMITS.title)
  const content = value.content.trim().slice(0, PROMPT_SHELF_LIMITS.content)
  if (!title || !content) {
    return null
  }
  const tags = Array.isArray(value.tags)
    ? normalizePromptTags(value.tags.filter((tag): tag is string => typeof tag === 'string'))
    : []
  const createdAt =
    typeof value.createdAt === 'number' && Number.isFinite(value.createdAt) ? value.createdAt : now
  const updatedAt =
    typeof value.updatedAt === 'number' && Number.isFinite(value.updatedAt)
      ? value.updatedAt
      : createdAt
  return {
    id: typeof value.id === 'string' && value.id.length > 0 ? value.id : uid(),
    title,
    content,
    tags,
    pinned: value.pinned === true,
    createdAt,
    updatedAt
  }
}

export function normalizePromptShelf(raw: unknown, now = Date.now()): PromptSnippet[] | null {
  if (!raw || typeof raw !== 'object') {
    return null
  }
  const value = raw as { version?: unknown; snippets?: unknown }
  if (value.version !== PROMPT_SHELF_VERSION || !Array.isArray(value.snippets)) {
    return null
  }
  const snippets: PromptSnippet[] = []
  for (const entry of value.snippets) {
    const snippet = normalizeStoredSnippet(entry, now)
    if (snippet) {
      snippets.push(snippet)
    }
  }
  return snippets
}

export type PromptShelfLoadResult = {
  snippets: PromptSnippet[]
  loadError: boolean
  storageError: boolean
}

export function loadPromptShelf(storage: PromptStorage, now = Date.now()): PromptShelfLoadResult {
  let raw: string | null
  try {
    raw = storage.getItem(PROMPT_SHELF_STORAGE_KEY)
  } catch {
    return { snippets: seededSnippets(now), loadError: false, storageError: true }
  }
  if (raw === null) {
    return { snippets: seededSnippets(now), loadError: false, storageError: false }
  }
  try {
    const snippets = normalizePromptShelf(JSON.parse(raw), now)
    return snippets
      ? { snippets, loadError: false, storageError: false }
      : { snippets: [], loadError: true, storageError: false }
  } catch {
    return { snippets: [], loadError: true, storageError: false }
  }
}

export function savePromptShelf(
  storage: PromptStorage,
  snippets: readonly PromptSnippet[]
): boolean {
  try {
    storage.setItem(
      PROMPT_SHELF_STORAGE_KEY,
      JSON.stringify({ version: PROMPT_SHELF_VERSION, snippets })
    )
    return true
  } catch {
    return false
  }
}

export function updatePromptSnippet(
  snippets: readonly PromptSnippet[],
  id: string,
  input: PromptSnippetInput,
  now = Date.now()
): PromptSnippet[] {
  const title = input.title.trim().slice(0, PROMPT_SHELF_LIMITS.title)
  const content = input.content.trim().slice(0, PROMPT_SHELF_LIMITS.content)
  if (!title || !content) {
    throw new Error('Prompt title and content are required')
  }
  return snippets.map((snippet) =>
    snippet.id === id
      ? {
          ...snippet,
          title,
          content,
          tags: normalizePromptTags(input.tags),
          pinned: Boolean(input.pinned),
          updatedAt: now
        }
      : snippet
  )
}

type PromptFilterable = Pick<PromptSnippet, 'title' | 'content' | 'tags' | 'pinned'>

export function orderedPromptSnippets<T extends PromptFilterable>(snippets: readonly T[]): T[] {
  return [
    ...snippets.filter((snippet) => snippet.pinned),
    ...snippets.filter((snippet) => !snippet.pinned)
  ]
}

export function filterPromptSnippets<T extends PromptFilterable>(
  snippets: readonly T[],
  query: string,
  tag: string | null
): T[] {
  const needle = query.trim().toLocaleLowerCase()
  return orderedPromptSnippets(snippets).filter((snippet) => {
    if (tag && !snippet.tags.includes(tag)) {
      return false
    }
    if (!needle) {
      return true
    }
    return (
      snippet.title.toLocaleLowerCase().includes(needle) ||
      snippet.content.toLocaleLowerCase().includes(needle) ||
      snippet.tags.some((item) => item.toLocaleLowerCase().includes(needle))
    )
  })
}

export function promptShelfTags(snippets: readonly PromptFilterable[]): string[] {
  const tags = new Set<string>()
  for (const snippet of snippets) {
    for (const tag of snippet.tags) {
      tags.add(tag)
    }
  }
  return [...tags].sort((a, b) => a.localeCompare(b, 'zh-CN'))
}

export type PromptInsertion = { draft: string; caret: number }

function beforeSeparator(before: string): string {
  if (!before) {
    return ''
  }
  if (before.endsWith('\n\n')) {
    return ''
  }
  if (before.endsWith('\n')) {
    return '\n'
  }
  return '\n\n'
}

function afterSeparator(after: string): string {
  if (!after) {
    return ''
  }
  if (after.startsWith('\n\n')) {
    return ''
  }
  if (after.startsWith('\n')) {
    return '\n'
  }
  return '\n\n'
}

export function insertPromptAtDraft(
  draft: string,
  content: string,
  start = draft.length,
  end = start
): PromptInsertion {
  const from = Math.max(0, Math.min(draft.length, Number.isFinite(start) ? start : draft.length))
  const to = Math.max(from, Math.min(draft.length, Number.isFinite(end) ? end : from))
  const before = draft.slice(0, from)
  const after = draft.slice(to)
  const leading = beforeSeparator(before)
  const trailing = afterSeparator(after)
  const inserted = leading + content + trailing
  return {
    draft: before + inserted + after,
    caret: before.length + leading.length + content.length
  }
}
