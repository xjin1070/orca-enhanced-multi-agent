import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'

export type BotGroupTraceState = 'running' | 'completed' | 'failed'

export type BotGroupTraceEntry = {
  key: string
  kind: 'reasoning' | 'tool' | 'diff'
  title: string
  detail?: string
  state?: BotGroupTraceState
}

export type BotGroupTraceSummary = {
  total: number
  shown: BotGroupTraceEntry[]
  hidden: number
  reasoning: number
  tools: number
  running: number
  failed: number
  diffs: number
}

const TOOL_DETAIL_KEYS = [
  'command',
  'cmd',
  'file_path',
  'filePath',
  'path',
  'description',
  'pattern',
  'query',
  'url',
  'prompt',
  'title'
] as const

function compact(text: string, limit: number): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length > limit ? `${oneLine.slice(0, Math.max(0, limit - 1))}…` : oneLine
}

/** Keep transient credentials out of the compact cards; detailed mode is Orca's own raw transcript. */
export function redactBotGroupTraceDetail(text: string): string {
  return text
    .replace(
      /\b(sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{12,}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
      '[REDACTED]'
    )
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[REDACTED]')
    .replace(
      /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|passwd|authorization)\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s"'&]+)/gi,
      '$1[REDACTED]'
    )
}

function toolDetail(input: unknown): string | undefined {
  if (input === null || input === undefined) return undefined
  if (typeof input === 'string') return compact(redactBotGroupTraceDetail(input), 180)
  if (typeof input !== 'object') return compact(String(input), 180)
  const record = input as Record<string, unknown>
  for (const key of TOOL_DETAIL_KEYS) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) {
      return compact(redactBotGroupTraceDetail(value), 180)
    }
    if (key === 'command' && Array.isArray(value)) {
      const parts = value.filter((part): part is string => typeof part === 'string')
      if (parts.length > 0) return compact(redactBotGroupTraceDetail(parts.join(' ')), 180)
    }
  }
  try {
    return compact(redactBotGroupTraceDetail(JSON.stringify(input)), 180)
  } catch {
    return undefined
  }
}

function reasoningDetail(blocks: readonly { type: string; text?: string }[]): string | undefined {
  const text = blocks
    .filter(
      (block): block is { type: 'text'; text: string } =>
        block.type === 'text' && typeof block.text === 'string'
    )
    .map((block) => block.text)
    .join('\n')
  return text.trim() ? compact(redactBotGroupTraceDetail(text), 260) : undefined
}

/**
 * Condense one Bot member turn's durable journal into observable process only.
 * Orca records provider reasoning summaries as role='reasoning' messages; it does not
 * persist or expose private chain-of-thought. Tool calls stay labelled by their state.
 */
export function summarizeBotGroupTrace(
  items: readonly AgentJournalRenderItem[],
  maxEntries = 8
): BotGroupTraceSummary {
  const entries: BotGroupTraceEntry[] = []
  let reasoning = 0
  let tools = 0
  let running = 0
  let failed = 0
  let diffs = 0
  for (const item of items) {
    const body = item.body
    if (body.kind === 'tool-call') {
      const state: BotGroupTraceState = body.state
      const detail = toolDetail(body.input)
      entries.push({
        key: item.itemId,
        kind: 'tool',
        title: body.name || 'tool',
        ...(detail ? { detail } : {}),
        state
      })
      tools += 1
      if (state === 'running') running += 1
      if (state === 'failed') failed += 1
    } else if (body.kind === 'message' && body.role === 'reasoning') {
      const detail = reasoningDetail(body.blocks)
      if (!detail) continue
      entries.push({ key: item.itemId, kind: 'reasoning', title: 'reasoning', detail })
      reasoning += 1
    } else if (body.kind === 'diff') {
      entries.push({ key: item.itemId, kind: 'diff', title: body.path })
      diffs += 1
    }
  }
  const limit = Math.max(1, maxEntries)
  const shown = entries.length > limit ? entries.slice(-limit) : entries
  return {
    total: entries.length,
    shown,
    hidden: entries.length - shown.length,
    reasoning,
    tools,
    running,
    failed,
    diffs
  }
}
