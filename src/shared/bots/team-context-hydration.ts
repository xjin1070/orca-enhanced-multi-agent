import type { TeamContextSummary, TeamEvent } from './team-context-types'
import {
  compareTeamEvents,
  persistedTeamDigest,
  renderTeamDigestWithinBudget,
  TEAM_CONTEXT_DIGEST_GENERATOR
} from './team-context-reader-digest'
import { teamEventActorLabel } from './team-context-reader-digest-content'

export { TEAM_DIGEST_PREVIEW_MAX_CHARS } from './team-context-reader-digest-content'
export { deterministicTeamDigest } from './team-context-reader-digest'

export const TEAM_CONTEXT_DEFAULT_BUDGET = 24_000
const SUMMARY_TRAILER = '\n--- complete original tail begins after the summarized prefix ---\n'

export type TeamContextHydration = {
  fromSeq: number
  throughSeq: number
  summaryThroughSeq: number
  summary?: TeamContextSummary
  contextText: string
  rawCount: number
}

function rawLine(event: TeamEvent): string {
  const entity = event.entityKind
    ? ` ${event.entityKind}:${event.entityId ?? ''}@${event.entityRevision ?? '-'}`
    : ''
  return `[${event.seq}] ${event.kind} · ${teamEventActorLabel(event)}${entity} :: ${JSON.stringify(event.payload)}`
}

function renderHydration(
  events: readonly TeamEvent[],
  fromSeq: number,
  throughSeq: number,
  budgetChars: number
): { text: string; split: number } {
  const open = `<team_context coverage="seq ${fromSeq}..${throughSeq}" visible_events="${events.length}" policy="no silent omission">\n`
  const footer = '\n</team_context>'
  if (events.length === 0) {
    return { text: `${open}(No visible events in this range.)${footer}`, split: 0 }
  }
  const raw = events.map(rawLine)
  const all = open + raw.join('\n') + footer
  if (all.length <= budgetChars) {
    return { text: all, split: 0 }
  }
  const rawTailLength = Array.from({ length: events.length + 1 }, () => 0)
  for (let index = events.length - 1; index >= 0; index--) {
    rawTailLength[index] =
      raw[index]!.length + (index + 1 < events.length ? 1 + rawTailLength[index + 1]! : 0)
  }
  const digestFooter = '\n</team_prefix_summary>'
  const attempt = (relaxed: boolean): { text: string; split: number } | null => {
    for (let split = 1; split <= events.length; split++) {
      const prefix = events.slice(0, split)
      const digestLead = `<team_prefix_summary seq="${prefix[0]!.seq}..${prefix[split - 1]!.seq}" covered_events="${split}" generator="${TEAM_CONTEXT_DIGEST_GENERATOR}">\n`
      const suffixLength =
        split < events.length ? SUMMARY_TRAILER.length + rawTailLength[split]! : 0
      const fixed =
        open.length + digestLead.length + digestFooter.length + suffixLength + footer.length
      const available = budgetChars - fixed
      if (available <= 0) {
        continue
      }
      const rendered = renderTeamDigestWithinBudget(prefix, available, relaxed)
      if (!rendered.complete) {
        continue
      }
      const suffix = split < events.length ? SUMMARY_TRAILER + raw.slice(split).join('\n') : ''
      const text = open + digestLead + rendered.text + digestFooter + suffix + footer
      if (text.length <= budgetChars) {
        return { text, split }
      }
    }
    return null
  }
  // Prefer the longest complete raw tail whose every digest line keeps a readable floor; only then relax the floor.
  const strict = attempt(false)
  if (strict !== null) {
    return strict
  }
  const relaxed = attempt(true)
  if (relaxed !== null) {
    return relaxed
  }
  // Pathological budgets cannot expand every event. Keep the bounded, explicitly marked digest and never exceed the budget.
  const available = Math.max(0, budgetChars - open.length - footer.length)
  const fallback = renderTeamDigestWithinBudget(events, available).text
  const text = open + fallback + footer
  return {
    text: text.length <= budgetChars ? text : text.slice(0, Math.max(0, budgetChars)),
    split: events.length
  }
}

/** Full raw events when they fit; otherwise a persisted digest for the oldest unread prefix + untouched raw tail. */
export function hydrateTeamContext(args: {
  events: readonly TeamEvent[]
  fromSeq: number
  throughSeq: number
  memberId: string
  groupId: string
  budgetChars?: number
  now: number
}): TeamContextHydration {
  const budget = Math.max(256, args.budgetChars ?? TEAM_CONTEXT_DEFAULT_BUDGET)
  const ordered = [...args.events].sort(compareTeamEvents)
  const { text, split } = renderHydration(ordered, args.fromSeq, args.throughSeq, budget)
  if (split === 0) {
    return {
      fromSeq: args.fromSeq,
      throughSeq: args.throughSeq,
      summaryThroughSeq: args.fromSeq - 1,
      contextText: text,
      rawCount: ordered.length
    }
  }
  const prefix = ordered.slice(0, split)
  const summary: TeamContextSummary = {
    groupId: args.groupId,
    memberId: args.memberId,
    fromSeq: args.fromSeq,
    throughSeq: prefix.at(-1)?.seq ?? args.fromSeq,
    revision: 1,
    coveredCount: prefix.length,
    summary: persistedTeamDigest(prefix),
    generator: TEAM_CONTEXT_DIGEST_GENERATOR,
    createdAt: args.now
  }
  return {
    fromSeq: args.fromSeq,
    throughSeq: args.throughSeq,
    summaryThroughSeq: summary.throughSeq,
    summary,
    contextText: text,
    rawCount: ordered.length - split
  }
}
