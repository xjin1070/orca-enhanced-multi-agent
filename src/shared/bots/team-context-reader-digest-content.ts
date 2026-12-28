import type { TeamEvent } from './team-context-types'

/** Hard ceiling for one event's readable excerpt inside any digest; originals stay in the raw tail or team_events. */
export const TEAM_DIGEST_PREVIEW_MAX_CHARS = 240
export const TEAM_DIGEST_ELLIPSIS = '…'
export const TEAM_DIGEST_ACTOR_MAX_CHARS = 48

export function teamEventActorLabel(event: TeamEvent): string {
  return event.actor.name ?? event.actor.id ?? event.actor.kind
}

function compactJson(value: unknown): string {
  try {
    const text = JSON.stringify(value)
    return text === undefined ? String(value) : text
  } catch {
    return String(value)
  }
}

function singleLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function readableFragment(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const text = singleLine(value)
    return text.length > 0 ? text : undefined
  }
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value)
  }
  return undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const GENERIC_READABLE_KEYS = [
  'text',
  'reply',
  'summary',
  'decision',
  'question',
  'title',
  'description',
  'name',
  'path',
  'content',
  'message',
  'reason',
  'error',
  'note'
] as const

function readableKeysFor(kind: TeamEvent['kind']): readonly string[] {
  switch (kind) {
    case 'message.posted':
      return ['text']
    case 'message.reply_completed':
      return ['reply']
    case 'announcement.published':
      return ['title', 'text']
    case 'task.created':
      return ['title', 'description']
    case 'decision.recorded':
      return ['decision', 'question']
    case 'file.declared':
    case 'file.updated':
    case 'file.missing':
      return ['name', 'path']
    default:
      return GENERIC_READABLE_KEYS
  }
}

function artifactNames(artifacts: readonly unknown[]): string[] {
  const names: string[] = []
  for (const artifact of artifacts) {
    if (typeof artifact === 'string') {
      const name = singleLine(artifact)
      if (name) {
        names.push(name)
      }
    } else if (isRecord(artifact)) {
      const name = readableFragment(artifact.name) ?? readableFragment(artifact.path)
      if (name) {
        names.push(name)
      }
    }
  }
  return names
}

function changedKeys(changed: unknown): string[] {
  if (isRecord(changed)) {
    return Object.keys(changed).sort()
  }
  if (Array.isArray(changed)) {
    return changed.filter((key): key is string => typeof key === 'string')
  }
  return []
}

/** Readable, single-line, fact-preserving excerpt source for one event payload. Never invents values. */
export function readableEventBody(event: TeamEvent): string {
  const body = event.payload
  if (typeof body === 'string') {
    return singleLine(body)
  }
  if (body === null || body === undefined) {
    return String(body)
  }
  if (typeof body !== 'object') {
    return String(body)
  }
  if (Array.isArray(body)) {
    return singleLine(compactJson(body))
  }
  const record = body as Record<string, unknown>
  const parts: string[] = []
  const add = (fragment: string | undefined): void => {
    if (fragment && !parts.includes(fragment)) {
      parts.push(fragment)
    }
  }
  for (const key of readableKeysFor(event.kind)) {
    add(readableFragment(record[key]))
  }
  const review = record.review
  if (isRecord(review)) {
    add(readableFragment(review.summary))
    if (Array.isArray(review.artifacts)) {
      const names = artifactNames(review.artifacts)
      if (names.length > 0) {
        add(`artifacts: ${names.join(', ')}`)
      }
    }
  }
  const followUp = record.followUp
  if (isRecord(followUp)) {
    add(readableFragment(followUp.question))
  }
  const keys = changedKeys(record.changed)
  if (keys.length > 0) {
    add(`changed: ${keys.join(', ')}`)
  }
  return parts.length > 0 ? parts.join(' — ') : singleLine(compactJson(body))
}

/** Truncate at a hard limit, counting the ellipsis inside the limit. */
export function boundedTeamDigestText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text
  }
  if (maxChars <= 1) {
    return TEAM_DIGEST_ELLIPSIS.slice(0, Math.max(0, maxChars))
  }
  return text.slice(0, maxChars - 1) + TEAM_DIGEST_ELLIPSIS
}
