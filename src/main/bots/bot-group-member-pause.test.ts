import { describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../shared/bots/bot-group'
import type { BotGroupRuntime } from './bot-group-runtime'
import { botGroupMemberPausedForSession, setBotGroupMemberPaused } from './bot-group-member-pause'

function fixture() {
  let original: BotGroup = {
    id: 'group-a',
    name: '工程小组',
    hostId: 'local',
    revision: 4,
    folder: 'group-a',
    folderWorkspaceId: 'workspace-a',
    createdAt: 1,
    members: [
      { botId: 'agent', sessionId: 'group-a-agent' },
      { botId: 'other', sessionId: 'group-a-other' }
    ],
    threads: [
      {
        id: 'thread-a',
        createdAt: 2,
        members: [
          { botId: 'agent', sessionId: 'thread-a-agent' },
          { botId: 'other', sessionId: 'thread-a-other' }
        ]
      }
    ],
    formerSessionIds: [],
    replyMode: { kind: 'all' }
  }
  const otherGroup: BotGroup = {
    ...original,
    id: 'group-b',
    name: '刷题群',
    folder: 'group-b',
    folderWorkspaceId: 'workspace-b',
    members: [
      { botId: 'agent', sessionId: 'group-b-agent' },
      { botId: 'other', sessionId: 'group-b-other' }
    ],
    threads: undefined
  }
  let current = original
  const put = vi.fn((group: BotGroup) => {
    original = group
    current = group
  })
  const changed = vi.fn()
  const store = {
    get: (groupId: string) => {
      if (groupId === 'group-a') return current
      if (groupId === 'group-b') return otherGroup
      throw new Error('missing group')
    },
    put,
    memberOf: (sessionId: string) => {
      for (const group of [current, otherGroup]) {
        const member = group.members.find((entry) => entry.sessionId === sessionId)
        if (member) return { group, member, threadId: undefined }
      }
      return null
    }
  }
  const groups = {
    db: {},
    queues: new Map(),
    store,
    changed,
    runtime: { bots: { enabled: () => false } }
  } as unknown as BotGroupRuntime
  return { groups, store, put, changed, otherGroup }
}

describe('group-scoped member pause', () => {
  it('pauses one Bot only in the selected group and all its threads, leaving another group untouched', async () => {
    const { groups, store, changed, otherGroup } = fixture()
    const bot = { paused: false }
    const updated = await setBotGroupMemberPaused(groups, {
      groupId: 'group-a',
      botId: 'agent',
      paused: true
    })
    expect(updated.revision).toBe(5)
    expect(updated.members.find((member) => member.botId === 'agent')?.paused).toBe(true)
    expect(updated.members.find((member) => member.botId === 'other')?.paused).toBeUndefined()
    expect(updated.threads![0]!.members.find((member) => member.botId === 'agent')?.paused).toBe(
      true
    )
    expect(
      updated.threads![0]!.members.find((member) => member.botId === 'other')?.paused
    ).toBeUndefined()
    expect(store.get('group-b')).toBe(otherGroup)
    expect(
      store.get('group-b').members.find((member) => member.botId === 'agent')?.paused
    ).toBeUndefined()
    expect(bot.paused).toBe(false)
    expect(changed).toHaveBeenCalledWith('group-a')
    expect(changed).not.toHaveBeenCalledWith('group-b')
  })

  it('resumes only the scoped member and clears the stored pause field', async () => {
    const { groups, store } = fixture()
    await setBotGroupMemberPaused(groups, { groupId: 'group-a', botId: 'agent', paused: true })
    const resumed = await setBotGroupMemberPaused(groups, {
      groupId: 'group-a',
      botId: 'agent',
      paused: false
    })
    expect(resumed.revision).toBe(6)
    const member = store.get('group-a').members.find((entry) => entry.botId === 'agent')!
    expect(member.paused).toBeUndefined()
    expect('paused' in member).toBe(false)
    expect(
      store.get('group-a').members.find((entry) => entry.botId === 'other')?.paused
    ).toBeUndefined()
  })

  it('resolves mail admission from the member session, so the same Bot stays available in another group', async () => {
    const { groups } = fixture()
    expect(botGroupMemberPausedForSession(groups, 'group-a-agent')).toBe(false)
    await setBotGroupMemberPaused(groups, { groupId: 'group-a', botId: 'agent', paused: true })
    expect(botGroupMemberPausedForSession(groups, 'group-a-agent')).toBe(true)
    expect(botGroupMemberPausedForSession(groups, 'group-b-agent')).toBe(false)
    expect(botGroupMemberPausedForSession(groups, 'group-a-other')).toBe(false)
  })
})
