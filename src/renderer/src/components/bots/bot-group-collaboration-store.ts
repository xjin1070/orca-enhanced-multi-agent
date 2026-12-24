import { useEffect, useSyncExternalStore } from 'react'
import { callBotRpc } from '@/lib/bot-hosts'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type {
  BotGroupCollaborationSnapshot,
  BotGroupTaskPatch
} from '../../../../shared/bots/bot-group-collaboration'

const EMPTY: BotGroupCollaborationSnapshot = {
  groupId: '',
  announcement: null,
  reads: [],
  tasks: [],
  totalProgress: 0,
  updatedAt: 0
}
const states = new Map<string, BotGroupCollaborationSnapshot>()
const errors = new Map<string, string>()
const listeners = new Set<() => void>()
const timers = new Map<string, ReturnType<typeof setInterval>>()
let activeGroups = new Map<string, BotGroup>()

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
  method: string,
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
  stopTask: (group: BotGroup, taskId: string, expectedRevision: number) =>
    mutate(group, 'bots.groups.tasks.stop', { taskId, expectedRevision }),
  publishAnnouncement: (
    group: BotGroup,
    input: {
      expectedVersion: number
      title: string
      text: string
      attachments: { name: string; mime: string; bytes: number; dataBase64: string }[]
    }
  ) => mutate(group, 'bots.groups.announcement.publish', input),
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
    void refreshBotGroupCollaboration(groupId)
    if (!timers.has(groupId))
      timers.set(
        groupId,
        setInterval(() => void refreshBotGroupCollaboration(groupId), 1500)
      )
    return () => {
      activeGroups.delete(groupId)
      const timer = timers.get(groupId)
      if (timer) {
        clearInterval(timer)
        timers.delete(groupId)
      }
    }
  }, [group, groupId])
  return { snapshot: snapshot.groupId === groupId ? snapshot : { ...EMPTY, groupId }, error }
}
