import type { TeamEvent } from './team-context-types'
import {
  boundedTeamDigestText,
  readableEventBody,
  teamEventActorLabel,
  TEAM_DIGEST_ACTOR_MAX_CHARS,
  TEAM_DIGEST_ELLIPSIS,
  TEAM_DIGEST_PREVIEW_MAX_CHARS
} from './team-context-reader-digest-content'

export const TEAM_CONTEXT_DIGEST_GENERATOR = 'deterministic-v1'
const DIGEST_EVENT_ID_MAX_CHARS = 64
const SUMMARY_MIN_PERSISTED_CHARS = 8_000
const SUMMARY_PERSISTED_PREVIEW_FLOOR = 24

export function compareTeamEvents(left: TeamEvent, right: TeamEvent): number {
  if (left.seq !== right.seq) {
    return left.seq - right.seq
  }
  return left.eventId < right.eventId ? -1 : left.eventId > right.eventId ? 1 : 0
}

function summaryLead(events: readonly TeamEvent[]): string {
  return `Summary covers ${events.length} visible event(s), seq ${events[0]?.seq ?? '-'}..${events.at(-1)?.seq ?? '-'}; originals stay queryable by seq.\n`
}

function inventoryLine(events: readonly TeamEvent[]): string {
  const counts = new Map<string, number>()
  for (const event of events) {
    counts.set(event.kind, (counts.get(event.kind) ?? 0) + 1)
  }
  const inventory = [...counts]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([kind, count]) => `${kind}=${count}`)
    .join(', ')
  return `Inventory: ${inventory}\n`
}

type DigestLayout = {
  readonly name: string
  readonly lead: boolean
  readonly inventory: boolean
  readonly eventId: boolean
  readonly spaced: boolean
  readonly floor: number
}

/**
 * Layouts from richest to tightest. Every layout keeps one complete line per summarized event:
 * seq, kind, actor and a bounded readable payload excerpt. Tight layouts drop optional headings
 * first, then the event id, then separator spacing before they shorten excerpts below their floor.
 */
const DIGEST_LAYOUTS: readonly DigestLayout[] = [
  { name: 'detailed', lead: true, inventory: true, eventId: true, spaced: true, floor: 24 },
  { name: 'standard', lead: true, inventory: false, eventId: true, spaced: true, floor: 16 },
  {
    name: 'compact-id',
    lead: false,
    inventory: false,
    eventId: true,
    spaced: false,
    floor: 4
  },
  { name: 'compact', lead: false, inventory: false, eventId: false, spaced: false, floor: 4 },
  { name: 'minimal', lead: false, inventory: false, eventId: false, spaced: false, floor: 3 }
]

function digestHead(event: TeamEvent, layout: DigestLayout): string {
  const identity = layout.eventId
    ? `#${boundedTeamDigestText(singleLineId(event.eventId), DIGEST_EVENT_ID_MAX_CHARS)}`
    : ''
  const kind = singleLineId(String(event.kind))
  const actor = boundedTeamDigestText(
    singleLineId(teamEventActorLabel(event)),
    TEAM_DIGEST_ACTOR_MAX_CHARS
  )
  return layout.spaced
    ? `[${event.seq}] ${kind}${identity} · ${actor} :: `
    : `[${event.seq}]${kind}${identity} ${actor}:`
}

function singleLineId(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

type DigestScaffold = {
  readonly leadText: string
  readonly heads: readonly string[]
  readonly contents: readonly string[]
  readonly baseLength: number
}

function buildScaffold(events: readonly TeamEvent[], layout: DigestLayout): DigestScaffold {
  const leadText =
    (layout.lead ? summaryLead(events) : '') + (layout.inventory ? inventoryLine(events) : '')
  const heads = events.map((event) => digestHead(event, layout))
  const contents = events.map((event) => readableEventBody(event))
  let baseLength = leadText.length + Math.max(0, events.length - 1)
  for (const head of heads) {
    baseLength += head.length
  }
  return { leadText, heads, contents, baseLength }
}

function previewFor(content: string, cap: number): string {
  if (content.length <= cap) {
    return content
  }
  return content.slice(0, cap) + TEAM_DIGEST_ELLIPSIS
}

function previewCost(content: string, cap: number): number {
  return content.length <= cap ? content.length : cap + TEAM_DIGEST_ELLIPSIS.length
}

/** Largest uniform excerpt cap (up to the hard ceiling) that fits every event's preview in the available room. */
function allocatePreviewCap(contents: readonly string[], available: number): number {
  if (available < 0) {
    return -1
  }
  const costAt = (cap: number): number => {
    let total = 0
    for (const content of contents) {
      total += previewCost(content, cap)
    }
    return total
  }
  if (costAt(0) > available) {
    return -1
  }
  let low = 0
  let high = TEAM_DIGEST_PREVIEW_MAX_CHARS
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (costAt(middle) <= available) {
      low = middle
    } else {
      high = middle - 1
    }
  }
  return low
}

function renderWithLayout(
  events: readonly TeamEvent[],
  layout: DigestLayout,
  maxChars: number,
  relaxed: boolean
): string | null {
  const scaffold = buildScaffold(events, layout)
  const cap = allocatePreviewCap(scaffold.contents, maxChars - scaffold.baseLength)
  if (cap < 0) {
    return null
  }
  const hasReadableContent = scaffold.contents.some((content) => content.length > 0)
  if (hasReadableContent && cap < (relaxed ? 1 : layout.floor)) {
    return null
  }
  const lines = scaffold.heads.map(
    (head, index) => head + previewFor(scaffold.contents[index]!, cap)
  )
  const text = scaffold.leadText + lines.join('\n')
  return text.length <= maxChars ? text : null
}

function omissionMarker(omitted: number, firstSeq: number, lastSeq: number): string {
  return `\n[digest omitted ${omitted} later event(s), seq ${firstSeq}..${lastSeq}; originals stay queryable by seq]`
}

/** Only reached when the configured budget cannot carry even a one-character excerpt for every event. It never pretends to be complete. */
function renderOverflowDigest(events: readonly TeamEvent[], maxChars: number): string {
  if (maxChars <= 0) {
    return ''
  }
  const layout = DIGEST_LAYOUTS.at(-1)!
  const scaffold = buildScaffold(events, layout)
  const previewCap = 1
  let text = ''
  let shown = 0
  for (let index = 0; index < events.length; index++) {
    const line = scaffold.heads[index]! + previewFor(scaffold.contents[index]!, previewCap)
    const omittedAfter = events.length - index - 1
    const marker =
      omittedAfter > 0
        ? omissionMarker(omittedAfter, events[index + 1]!.seq, events.at(-1)!.seq)
        : ''
    const separator = shown > 0 ? '\n' : ''
    if (text.length + separator.length + line.length + marker.length > maxChars) {
      break
    }
    text += separator + line
    shown += 1
  }
  if (shown === events.length) {
    return text
  }
  if (shown === 0) {
    const notice = `Digest budget too small to expand ${events.length} event(s), seq ${events[0]?.seq ?? '-'}..${events.at(-1)?.seq ?? '-'}; originals stay queryable by seq.`
    return notice.slice(0, maxChars)
  }
  return text + omissionMarker(events.length - shown, events[shown]!.seq, events.at(-1)!.seq)
}

/**
 * Render a bounded digest for already-ordered events. The complete flag is true only when every event
 * received a line with its readable floor; otherwise the text carries an explicit omission marker.
 */
export function renderTeamDigestWithinBudget(
  events: readonly TeamEvent[],
  maxChars: number,
  relaxed = false
): { text: string; complete: boolean } {
  for (const layout of DIGEST_LAYOUTS) {
    const rendered = renderWithLayout(events, layout, maxChars, relaxed)
    if (rendered !== null) {
      return { text: rendered, complete: true }
    }
  }
  return { text: renderOverflowDigest(events, maxChars), complete: false }
}

function persistedDigestBudget(events: readonly TeamEvent[]): number {
  const scaffold = buildScaffold(events, DIGEST_LAYOUTS[0]!)
  let previews = 0
  for (const content of scaffold.contents) {
    previews += previewCost(content, SUMMARY_PERSISTED_PREVIEW_FLOOR)
  }
  return Math.max(SUMMARY_MIN_PERSISTED_CHARS, scaffold.baseLength + previews)
}

/** Persisted summary: same deterministic generator, grown only as far as needed to keep every event readable. */
export function persistedTeamDigest(events: readonly TeamEvent[]): string {
  return renderTeamDigestWithinBudget(events, persistedDigestBudget(events)).text
}

/** Deterministic, range-complete digest. Every listed event keeps seq, kind, actor and a bounded readable excerpt. */
export function deterministicTeamDigest(events: readonly TeamEvent[], maxChars: number): string {
  const limit = Number.isFinite(maxChars) ? Math.max(0, Math.floor(maxChars)) : 0
  if (limit === 0) {
    return ''
  }
  const ordered = [...events].sort(compareTeamEvents)
  return renderTeamDigestWithinBudget(ordered, limit).text
}
