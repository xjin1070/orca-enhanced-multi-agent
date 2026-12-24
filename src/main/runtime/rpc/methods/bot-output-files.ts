import { statSync } from 'node:fs'
import { dirname, isAbsolute, resolve } from 'node:path'
import type { BotOutputFileResolution } from '../../../../shared/bots/bot-group-collaboration'

type VerifyInput = { candidates: string[]; baseDirectories: string[]; hints: string[] }
function statSafe(path: string) {
  try {
    return statSync(path)
  } catch {
    return null
  }
}

/** Turn a path-like token from a tool call/result into an existing directory anchor. BFS handles quoted
 *  paths with spaces, unquoted shell arguments, redirects and nonexistent output files inside real folders. */
function addAnchorFromToken(rawToken: string, anchors: Map<string, string>): void {
  const start = rawToken.trim().replace(/^["'`(]+|[\"'`),.;，。；]+$/g, '')
  if (!start) return
  const queue = [start]
  const seen = new Set<string>()
  while (queue.length > 0 && seen.size < 96) {
    const current = queue
      .shift()!
      .trim()
      .replace(/[),.;，。；]+$/g, '')
    if (!current || seen.has(current)) continue
    seen.add(current)
    const stat = statSafe(current)
    if (stat) {
      const directory = resolve(stat.isDirectory() ? current : dirname(current))
      anchors.set(directory.toLowerCase(), directory)
      return
    }
    const trimmed = current.replace(/\s+\S+$/, '')
    if (trimmed !== current && trimmed.length >= 3) queue.push(trimmed)
    const parent = dirname(current)
    if (parent !== current) queue.push(parent)
  }
}

function collectAnchors(rawHints: readonly string[], baseDirectories: readonly string[]): string[] {
  const anchors = new Map<string, string>()
  for (const base of baseDirectories) addAnchorFromToken(base, anchors)
  // Newest tool activity wins when several projects contain a same-named artifact.
  for (const raw of [...rawHints].reverse()) {
    if (raw.length > 6000) continue
    if (/^[A-Za-z]:[\\/]|^\//.test(raw.trim())) addAnchorFromToken(raw, anchors)
    for (const match of raw.matchAll(/[A-Za-z]:[\\/][^\r\n"'<>|?*`]+/g))
      addAnchorFromToken(match[0], anchors)
    for (const match of raw.matchAll(/(?:^|[\s"'=:(])(\/[^\s"'<>|?*`]+)/g))
      addAnchorFromToken(match[1] ?? '', anchors)
  }
  return [...anchors.values()]
}

function fileResolution(
  requested: string,
  stat: ReturnType<typeof statSafe>
): BotOutputFileResolution {
  return {
    requested,
    resolvedPath: stat?.isFile() ? resolve(requested) : null,
    exists: stat !== null,
    isFile: stat?.isFile() ?? false,
    size: stat?.isFile() ? stat.size : null
  }
}

function resolveCandidate(candidate: string, anchors: readonly string[]): BotOutputFileResolution {
  const cleaned = candidate.trim().replace(/^<|>$/g, '')
  if (!cleaned)
    return { requested: candidate, resolvedPath: null, exists: false, isFile: false, size: null }
  if (isAbsolute(cleaned) || /^[A-Za-z]:[\\/]/.test(cleaned))
    return fileResolution(cleaned, statSafe(cleaned))
  for (const anchor of anchors) {
    const joined = resolve(anchor, cleaned)
    const stat = statSafe(joined)
    if (stat?.isFile())
      return {
        requested: candidate,
        resolvedPath: joined,
        exists: true,
        isFile: true,
        size: stat.size
      }
  }
  return { requested: candidate, resolvedPath: null, exists: false, isFile: false, size: null }
}

/** Metadata-only verification of assistant-mentioned deliverables. Relative names resolve in the writer's
 *  folder plus directories evidenced by this turn's tool calls/results. Nothing is read or created. */
export function verifyBotOutputFiles(input: VerifyInput): BotOutputFileResolution[] {
  const anchors = collectAnchors(input.hints, input.baseDirectories)
  return input.candidates.map((candidate) => resolveCandidate(candidate, anchors))
}
