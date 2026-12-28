import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMember } from '../../shared/bots/groups/bot-group'
import type { TeamEvent } from '../../shared/bots/team-context-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import {
  appendBotGroupMemberJoinedEvents,
  appendBotGroupMemberLeftEvents,
  appendBotGroupMemberPausedEvents,
  botGroupMemberSeats,
  setBotGroupMemberPaused
} from './bot-group-member-pause'
import { createBotGroup, createBotGroupThread, updateBotGroup } from './groups/bot-group-membership'
import { runtimeBotGroups } from './groups/bot-group-runtime'

const seats = vi.hoisted(() => ({ next: 0 }))
vi.mock('./groups/bot-group-member-sessions', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    startMembers: async (_groups: unknown, bots: readonly Bot[]) =>
      bots.map((bot) => ({
        botId: bot.id,
        sessionId: `bot-group-member-test-${++seats.next}-${bot.id}`
      })),
    closeSessions: async () => {}
  }
})

const databases: OrchestrationDb[] = []
afterEach(() => {
  for (const database of databases.splice(0)) {
    database.close()
  }
  vi.restoreAllMocks()
})

function bot(id: string, name: string): Bot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: membership reads only these identity and permission fields from the test Bot.
  return {
    id,
    name,
    hostId: 'local',
    folderWorkspaceId: `fw-${name}`,
    agent: 'codex',
    avatar: null,
    permissionMode: 'auto'
  } as unknown as Bot
}

function world() {
  const db = new OrchestrationDb(':memory:')
  databases.push(db)
  const allBots = [bot('scout', 'Scout'), bot('other', 'Other'), bot('third', 'Third')]
  const runtime = {
    bots: {
      enabled: () => true,
      assertEnabled: () => {},
      list: () => allBots,
      createGroupHome: async (name: string) => ({
        folder: `group-${name}`,
        folderWorkspaceId: `fw-${name}`
      })
    },
    getOrchestrationDb: () => db,
    getExistingOrchestrationDbForReceipts: () => db,
    notifyBotGroupsChanged: () => {}
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture supplies only the runtime ports membership calls.
  const groups = runtimeBotGroups(runtime as unknown as OrcaRuntimeService)
  return { db, groups, allBots }
}

function eventBotId(event: TeamEvent): string {
  const payload = event.payload
  if (typeof payload !== 'object' || payload === null || !('botId' in payload)) {
    return ''
  }
  return String(payload.botId)
}

function member(group: BotGroup, roomId: string, botId: string): BotGroupMember {
  const seat = botGroupMemberSeats(group).find(
    (entry) => entry.roomId === roomId && entry.member.botId === botId
  )
  if (!seat) {
    throw new Error(`missing ${botId} in ${roomId || 'main'}`)
  }
  return seat.member
}

describe('member lifecycle team events', () => {
  it('records founding seats and fresh thread seats once, in their own rooms', async () => {
    const { db, groups } = world()
    const group = await createBotGroup(groups, { name: 'Crew', botIds: ['scout', 'other'] })
    const founding = db.listTeamEvents(group.id)
    expect(founding.map((event) => event.kind)).toEqual(['member.joined', 'member.joined'])
    expect(founding.map((event) => event.roomId)).toEqual(['', ''])
    for (const event of founding) {
      const joined = group.members.find((entry) => entry.sessionId === event.entityId)!
      expect(event).toMatchObject({
        groupId: group.id,
        kind: 'member.joined',
        actor: { kind: 'owner' },
        entityKind: 'member',
        entityId: joined.sessionId,
        entityRevision: 1,
        sourceKind: 'member',
        sourceKey: `member:${group.id}::member.joined:${joined.sessionId}`,
        payload: {
          botId: joined.botId,
          sessionId: joined.sessionId,
          roomId: '',
          groupRevision: 1
        }
      })
    }
    const made = await createBotGroupThread(groups, group.id)
    const threadId = made.threadId
    const afterThread = db.listTeamEvents(group.id)
    expect(afterThread).toHaveLength(4)
    const threadJoins = afterThread.slice(2)
    expect(threadJoins.map((event) => event.kind)).toEqual(['member.joined', 'member.joined'])
    expect(threadJoins.map((event) => event.roomId)).toEqual([threadId, threadId])
    for (const event of threadJoins) {
      const joined = member(made.group, threadId, eventBotId(event))
      expect(event).toMatchObject({
        entityId: joined.sessionId,
        sourceKey: `member:${group.id}:${threadId}:member.joined:${joined.sessionId}`,
        payload: {
          botId: joined.botId,
          sessionId: joined.sessionId,
          roomId: threadId,
          groupRevision: 1
        }
      })
    }
    const threadSeats = botGroupMemberSeats(made.group).filter((seat) => seat.roomId === threadId)
    expect(appendBotGroupMemberJoinedEvents(groups, made.group, threadSeats, 999)).toBe(0)
    expect(db.listTeamEvents(group.id)).toHaveLength(4)
  })

  it('records joins and leaves across every room when membership changes', async () => {
    const { db, groups } = world()
    const group = await createBotGroup(groups, { name: 'Crew', botIds: ['scout', 'other'] })
    const made = await createBotGroupThread(groups, group.id)
    const threadId = made.threadId
    const beforeJoin = db.listTeamEvents(group.id)
    expect(beforeJoin).toHaveLength(4)
    const joined = await updateBotGroup(groups, {
      groupId: group.id,
      revision: made.group.revision,
      botIds: ['scout', 'other', 'third']
    })
    expect(joined.revision).toBe(2)
    const thirdMain = member(joined, '', 'third')
    const thirdThread = member(joined, threadId, 'third')
    const afterJoin = db.listTeamEvents(group.id)
    expect(afterJoin).toHaveLength(6)
    const joins = afterJoin.slice(4)
    expect(joins.map((event) => [event.kind, event.roomId, event.entityId])).toEqual([
      ['member.joined', '', thirdMain.sessionId],
      ['member.joined', threadId, thirdThread.sessionId]
    ])
    for (const event of joins) {
      expect(event).toMatchObject({
        actor: { kind: 'owner' },
        entityKind: 'member',
        entityRevision: 2,
        payload: { botId: 'third', groupRevision: 2 }
      })
    }
    expect(
      appendBotGroupMemberJoinedEvents(
        groups,
        joined,
        botGroupMemberSeats(joined).filter((seat) => seat.member.botId === 'third'),
        999
      )
    ).toBe(0)
    expect(db.listTeamEvents(group.id)).toHaveLength(6)
    const oldOtherMain = member(joined, '', 'other')
    const oldOtherThread = member(joined, threadId, 'other')
    const leavingSeats = botGroupMemberSeats(joined).filter((seat) => seat.member.botId === 'other')
    const removed = await updateBotGroup(groups, {
      groupId: group.id,
      revision: joined.revision,
      botIds: ['scout', 'third']
    })
    expect(removed.revision).toBe(3)
    expect(botGroupMemberSeats(removed).some((seat) => seat.member.botId === 'other')).toBe(false)
    const afterLeft = db.listTeamEvents(group.id)
    expect(afterLeft).toHaveLength(8)
    const leaves = afterLeft.slice(6)
    expect(leaves.map((event) => [event.kind, event.roomId, event.entityId])).toEqual([
      ['member.left', '', oldOtherMain.sessionId],
      ['member.left', threadId, oldOtherThread.sessionId]
    ])
    for (const event of leaves) {
      expect(event).toMatchObject({
        actor: { kind: 'owner' },
        entityKind: 'member',
        entityRevision: 3,
        sourceKind: 'member',
        sourceKey: `member:${group.id}:${event.roomId}:member.left:${event.entityId}`,
        payload: {
          botId: 'other',
          sessionId: event.entityId,
          roomId: event.roomId,
          groupRevision: 3
        }
      })
    }
    expect(appendBotGroupMemberLeftEvents(groups, removed, leavingSeats, 999)).toBe(0)
    expect(db.listTeamEvents(group.id)).toHaveLength(8)
  })

  it('records each pause transition per seat, skips duplicates and resume, and allows a later pause', async () => {
    const { db, groups } = world()
    const group = await createBotGroup(groups, { name: 'Crew', botIds: ['scout', 'other'] })
    const made = await createBotGroupThread(groups, group.id)
    const threadId = made.threadId
    const beforePause = groups.store.get(group.id)
    const scoutMain = member(beforePause, '', 'scout')
    const scoutThread = member(beforePause, threadId, 'scout')
    const baseline = db.listTeamEvents(group.id).length
    const paused = await setBotGroupMemberPaused(groups, {
      groupId: group.id,
      botId: 'scout',
      paused: true
    })
    expect(paused.revision).toBe(2)
    const afterPause = db.listTeamEvents(group.id)
    expect(afterPause).toHaveLength(baseline + 2)
    const pauseEvents = afterPause.slice(baseline)
    expect(pauseEvents.map((event) => [event.kind, event.roomId, event.entityId])).toEqual([
      ['member.paused', '', scoutMain.sessionId],
      ['member.paused', threadId, scoutThread.sessionId]
    ])
    for (const event of pauseEvents) {
      expect(event).toMatchObject({
        actor: { kind: 'owner' },
        entityKind: 'member',
        entityRevision: 2,
        sourceKind: 'member',
        sourceKey: `member:${group.id}:${event.roomId}:member.paused:${event.entityId}:rev:2`,
        payload: {
          botId: 'scout',
          sessionId: event.entityId,
          roomId: event.roomId,
          groupRevision: 2,
          paused: true,
          scope: 'group'
        }
      })
    }
    expect(appendBotGroupMemberPausedEvents(groups, beforePause, paused, 'scout', 999)).toBe(0)
    const pausedAgain = await setBotGroupMemberPaused(groups, {
      groupId: group.id,
      botId: 'scout',
      paused: true
    })
    expect(pausedAgain.revision).toBe(3)
    expect(db.listTeamEvents(group.id)).toHaveLength(baseline + 2)
    const resumed = await setBotGroupMemberPaused(groups, {
      groupId: group.id,
      botId: 'scout',
      paused: false
    })
    expect(resumed.revision).toBe(4)
    expect(db.listTeamEvents(group.id)).toHaveLength(baseline + 2)
    const repaused = await setBotGroupMemberPaused(groups, {
      groupId: group.id,
      botId: 'scout',
      paused: true
    })
    expect(repaused.revision).toBe(5)
    const afterRepause = db.listTeamEvents(group.id)
    expect(afterRepause).toHaveLength(baseline + 4)
    expect(afterRepause.slice(baseline + 2).map((event) => event.sourceKey)).toEqual([
      `member:${group.id}::member.paused:${scoutMain.sessionId}:rev:5`,
      `member:${group.id}:${threadId}:member.paused:${scoutThread.sessionId}:rev:5`
    ])
    expect(
      afterRepause.every((event) => event.kind !== 'member.paused' || event.actor.kind === 'owner')
    ).toBe(true)
  })
})
