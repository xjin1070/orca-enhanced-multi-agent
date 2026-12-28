import { describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../shared/bots/groups/bot-group'
import type { BotGroupRuntime } from './groups/bot-group-runtime'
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
  const abandon = vi.fn((_input: { groupId: string; memberIds?: readonly string[] }) => 2)
  const appendTeamEvent = vi.fn((_input: unknown) => ({}))
  const transaction = vi.fn((work: () => void) => work())
  const store = {
    transaction,
    get: (groupId: string) => {
      if (groupId === 'group-a') {
        return current
      }
      if (groupId === 'group-b') {
        return otherGroup
      }
      throw new Error('missing group')
    },
    put,
    memberOf: (sessionId: string) => {
      for (const group of [current, otherGroup]) {
        const member = group.members.find((entry) => entry.sessionId === sessionId)
        if (member) {
          return { group, member, threadId: undefined }
        }
      }
      return null
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture supplies only the queues, store, notification and abandon ports used by scoped pause.
  const groups = {
    db: { abandonTeamMemberBatches: abandon, appendTeamEvent },
    queues: new Map(),
    store,
    changed,
    runtime: { bots: { enabled: () => false } }
  } as unknown as BotGroupRuntime
  return { groups, store, put, changed, otherGroup, abandon, appendTeamEvent, transaction }
}

describe('group-scoped member pause', () => {
  it('pauses one Bot only in the selected group and all its threads, leaving another group untouched', async () => {
    const { groups, store, changed, otherGroup, abandon, appendTeamEvent } = fixture()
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
    expect(abandon).toHaveBeenCalledTimes(1)
    expect(abandon).toHaveBeenCalledWith({
      groupId: 'group-a',
      memberIds: ['group-a-agent', 'thread-a-agent'],
      now: expect.any(Number)
    })
    expect(appendTeamEvent).toHaveBeenCalledTimes(2)
    expect(appendTeamEvent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        groupId: 'group-a',
        roomId: '',
        kind: 'member.paused',
        actor: { kind: 'owner' },
        entityKind: 'member',
        entityId: 'group-a-agent',
        entityRevision: 5,
        sourceKind: 'member',
        sourceKey: 'member:group-a::member.paused:group-a-agent:rev:5',
        payload: {
          botId: 'agent',
          sessionId: 'group-a-agent',
          roomId: '',
          groupRevision: 5,
          paused: true,
          scope: 'group'
        }
      })
    )
    expect(appendTeamEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        roomId: 'thread-a',
        entityId: 'thread-a-agent',
        sourceKey: 'member:group-a:thread-a:member.paused:thread-a-agent:rev:5'
      })
    )
  })

  it('resumes only the scoped member and clears the stored pause field', async () => {
    const { groups, store, abandon, appendTeamEvent, transaction } = fixture()
    await setBotGroupMemberPaused(groups, { groupId: 'group-a', botId: 'agent', paused: true })
    expect(abandon).toHaveBeenCalledTimes(1)
    expect(transaction).toHaveBeenCalledTimes(1)
    const resumed = await setBotGroupMemberPaused(groups, {
      groupId: 'group-a',
      botId: 'agent',
      paused: false
    })
    expect(resumed.revision).toBe(6)
    expect(abandon).toHaveBeenCalledTimes(1)
    expect(transaction).toHaveBeenCalledTimes(2)
    expect(appendTeamEvent).toHaveBeenCalledTimes(2)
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
