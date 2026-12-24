import { useEffect, useState } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { BotOutputFileResolution } from '../../../../shared/bots/bot-group-collaboration'
import type { BotOutputFile } from './bot-output-files'

/** Only backend-confirmed regular files become clickable deliverable cards. */
export function useVerifiedBotOutputFiles({
  group,
  candidates,
  hints,
  baseDirectories,
  working
}: {
  group: BotGroup | undefined
  candidates: readonly BotOutputFile[]
  hints: readonly string[]
  baseDirectories: readonly string[]
  working: boolean
}): BotOutputFile[] {
  const [files, setFiles] = useState<BotOutputFile[]>([])
  const candidateKey = candidates.map((file) => file.path).join('\u0000')
  const hintKey = hints.join('\u0001')
  const baseKey = baseDirectories.join('\u0001')
  useEffect(() => {
    if (working || !group || candidates.length === 0) {
      setFiles([])
      return
    }
    let cancelled = false
    const verify = async (): Promise<void> => {
      try {
        const result = await callBotRpc<{ files: BotOutputFileResolution[] }>(
          group,
          'bots.outputFiles.verify',
          {
            groupId: group.id,
            candidates: candidates.map((file) => file.path),
            hints,
            baseDirectories
          }
        )
        if (cancelled) return
        const seen = new Set<string>()
        const verified: BotOutputFile[] = []
        for (const file of result.files) {
          if (!file.exists || !file.isFile || !file.resolvedPath) continue
          const key = file.resolvedPath.replace(/\\/g, '/').toLowerCase()
          if (seen.has(key)) continue
          seen.add(key)
          verified.push({
            path: file.resolvedPath,
            name: file.resolvedPath.split(/[\\/]/).pop() || file.requested
          })
        }
        setFiles(verified)
      } catch {
        if (!cancelled) setFiles([])
      }
    }
    void verify()
    return () => {
      cancelled = true
    }
  }, [group, group?.id, working, candidateKey, hintKey, baseKey])
  return files
}
