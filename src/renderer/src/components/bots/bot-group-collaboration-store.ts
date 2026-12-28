import type { RpcMethodName } from '../../../../shared/rpc-contract/rpc-params-catalog.generated'
import { useEffect, useSyncExternalStore } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import type { BotGroup } from '../../../../shared/bots/groups/bot-group'
import type {
  BotGroupCollaborationSnapshot,
  BotGroupTaskPatch
} from '../../../../shared/bots/bot-group-collaboration'

const EMPTY: BotGroupCollaborationSnapshot = {
  groupId: '',
  announcement: null,
  reads: [],
  tasks: [],
  templates: [],
  cards: [],
  cardDeliveries: [],
  totalProgress: 0,
  updatedAt: 0
}
const states = new Map<string, BotGroupCollaborationSnapshot>()
const errors = new Map<string, string>()
const listeners = new Set<() => void>()
type Watcher = { refs: number; generation: number }
const watchers = new Map<string, Watcher>()
let nextGeneration = 0
const activeGroups = new Map<string, BotGroup>()
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function watchCollaboration(groupId: string, generation: number): Promise<void> {
  while (watchers.get(groupId)?.generation === generation) {
    const group = activeGroups.get(groupId)
    if (!group) return
    try {
      const since = states.get(groupId)?.updatedAt ?? 0
      const snapshot = await callBotRpc<BotGroupCollaborationSnapshot>(
        group,
        'bots.groups.collaboration.wait',
        { groupId, since, timeoutMs: 10000 }
      )
      if (watchers.get(groupId)?.generation !== generation) return
      const current = states.get(groupId)
      if (
        !current ||
        current.updatedAt !== snapshot.updatedAt ||
        current.groupId !== snapshot.groupId
      )
        setSnapshot(snapshot)
    } catch (error) {
      if (watchers.get(groupId)?.generation !== generation) return
      setError(groupId, error)
      await wait(1200)
    }
  }
}

function emit(): void {
  for (const listener of listeners) listener()
}
function setSnapshot(snapshot: BotGroupCollaborationSnapshot): void {
  states.set(snapshot.groupId, snapshot)
  errors.delete(snapshot.groupId)
  emit()
}
function setError(groupId: string, error: unknown): void {
  errors.set(groupId, error instanceof Error ? error.message : '读取任务池失败')
  emit()
}

export async function refreshBotGroupCollaboration(groupId: string): Promise<void> {
  const group = activeGroups.get(groupId)
  if (!group) return
  try {
    const snapshot = await callBotRpc<BotGroupCollaborationSnapshot>(
      group,
      'bots.groups.collaboration.read',
      { groupId }
    )
    setSnapshot(snapshot)
  } catch (error) {
    setError(groupId, error)
  }
}

async function mutate(
  group: BotGroup,
  method: RpcMethodName,
  params: Record<string, unknown>
): Promise<BotGroupCollaborationSnapshot | null> {
  try {
    const result = await callBotRpc<{ snapshot: BotGroupCollaborationSnapshot }>(group, method, {
      groupId: group.id,
      ...params
    })
    setSnapshot(result.snapshot)
    return result.snapshot
  } catch (error) {
    errors.set(group.id, error instanceof Error ? error.message : '操作失败')
    emit()
    return null
  }
}

export const collaborationActions = {
  createTask: (
    group: BotGroup,
    input: {
      title: string
      description?: string
      assigneeBotId?: string | null
      weight?: number
      priority?: 'low' | 'normal' | 'high'
    }
  ) => mutate(group, 'bots.groups.tasks.create', input),
  updateTask: (
    group: BotGroup,
    taskId: string,
    expectedRevision: number,
    patch: BotGroupTaskPatch
  ) => mutate(group, 'bots.groups.tasks.update', { taskId, expectedRevision, patch }),
  askTaskFollowUp: (group: BotGroup, taskId: string, expectedRevision: number, question: string) =>
    mutate(group, 'bots.groups.tasks.followUp', { taskId, expectedRevision, question }),
  stopTask: (group: BotGroup, taskId: string, expectedRevision: number) =>
    mutate(group, 'bots.groups.tasks.stop', { taskId, expectedRevision }),
  deleteTask: (group: BotGroup, taskId: string, expectedRevision: number) =>
    mutate(group, 'bots.groups.tasks.delete', { taskId, expectedRevision }),
  publishAnnouncement: (
    group: BotGroup,
    input: {
      expectedVersion: number
      title: string
      text: string
      attachments: { name: string; mime: string; bytes: number; dataBase64: string }[]
    }
  ) => mutate(group, 'bots.groups.announcement.publish', input),
  savePromptTemplate: (
    group: BotGroup,
    input: {
      templateId?: string
      expectedRevision?: number
      title: string
      content: string
      tags: string[]
      pinned: boolean
    }
  ) => mutate(group, 'bots.groups.templates.save', input),
  deletePromptTemplate: (group: BotGroup, templateId: string, expectedRevision: number) =>
    mutate(group, 'bots.groups.templates.delete', { templateId, expectedRevision }),
  savePublicCard: async (
    group: BotGroup,
    input: {
      botId: string
      specialties: string
      responsibilities: string
      avoid: string
      skills: string[]
      workDirectories: string[]
    }
  ) => {
    try {
      const result = await callBotRpc<{ card: BotGroupCollaborationSnapshot['cards'][number] }>(
        group,
        'bots.cards.save',
        input
      )
      await refreshBotGroupCollaboration(group.id)
      return result.card
    } catch (error) {
      setError(group.id, error)
      return null
    }
  },
  acknowledgeAnnouncement: async (group: BotGroup, botId: string, version: number) => {
    try {
      setSnapshot(
        await callBotRpc<BotGroupCollaborationSnapshot>(group, 'bots.groups.announcement.ack', {
          groupId: group.id,
          botId,
          version
        })
      )
    } catch (error) {
      setError(group.id, error)
    }
  }
}

/** Subscribe to an already-watched group's durable snapshot without starting another watcher. */
export function useBotGroupCollaborationSnapshot(groupId: string): BotGroupCollaborationSnapshot {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => states.get(groupId) ?? EMPTY,
    () => EMPTY
  )
}

export function useBotGroupCollaboration(group: BotGroup | undefined): {
  snapshot: BotGroupCollaborationSnapshot
  error: string | undefined
} {
  const groupId = group?.id ?? ''
  const snapshot = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => states.get(groupId) ?? EMPTY,
    () => EMPTY
  )
  const error = useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => errors.get(groupId),
    () => undefined
  )
  useEffect(() => {
    if (!group || !groupId) return
    activeGroups.set(groupId, group)
    const existing = watchers.get(groupId)
    if (existing) existing.refs += 1
    else {
      const generation = ++nextGeneration
      watchers.set(groupId, { refs: 1, generation })
      void refreshBotGroupCollaboration(groupId).then(() => {
        if (watchers.get(groupId)?.generation === generation)
          void watchCollaboration(groupId, generation)
      })
    }
    return () => {
      const watcher = watchers.get(groupId)
      if (!watcher) return
      watcher.refs -= 1
      if (watcher.refs <= 0) {
        watchers.delete(groupId)
        activeGroups.delete(groupId)
      }
    }
  }, [group, groupId])
  return { snapshot: snapshot.groupId === groupId ? snapshot : { ...EMPTY, groupId }, error }
}
