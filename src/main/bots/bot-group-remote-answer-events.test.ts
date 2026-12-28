import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup, BotGroupMessage, BotGroupRemoteAsk } from '../../shared/bots/groups/bot-group'
import { botGroupRoomMailAddress } from '../../shared/bots/groups/bot-group-room-mail'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { remoteAnswerEventInput, remoteRoomMailArrived } from './groups/bot-group-remote-answers'
import type { BotGroupRuntime } from './groups/bot-group-runtime'
import { BotGroupStore } from './groups/bot-group-store'

const ATLAS = {
  environmentId: 'env-s',
  botId: 'bot-0',
  chatSessionId: '55555555-5555-4555-8555-555555555555',
  computer: 'Build Box',
  joinedAfter: 0,
  name: 'Atlas',
  avatar: null,
  agent: 'claude' as const
}
const LOCAL = { botId: 'local', sessionId: 'seat-local' }
const databases: OrchestrationDb[] = []
afterEach(() => {
  for (const database of databases.splice(0)) {
    database.close()
  }
})

function groupsOn(orchestration: OrchestrationDb, store: BotGroupStore): BotGroupRuntime {
  const runtime = { getOrchestrationDb: () => orchestration }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: remote answer projection uses only these three ports.
  return { store, runtime, changed: () => {} } as unknown as BotGroupRuntime
}

function room() {
  const orchestration = new OrchestrationDb(':memory:')
  databases.push(orchestration)
  const { db } = orchestration
  const groups = groupsOn(orchestration, new BotGroupStore(db))
  const group: BotGroup = {
    id: 'group-1',
    name: 'Crew',
    hostId: 'local',
    revision: 1,
    folder: 'group-crew',
    folderWorkspaceId: 'home-1',
    createdAt: 1,
    members: [LOCAL],
    remoteMembers: [ATLAS],
    replyMode: { kind: 'mentions' }
  }
  groups.store.put(group)
  const conversation = orchestration.peerMail.openHomePeerMailConversation({
    environmentId: ATLAS.environmentId,
    peerFingerprint: 'fp-s',
    localParty: botGroupRoomMailAddress(group.id),
    localPaneKey: null
  })
  const ask = (id: string, requestId: string, threadId?: string) => {
    const message: Omit<BotGroupMessage, 'sequence'> = {
      id,
      groupId: group.id,
      ...(threadId ? { threadId } : {}),
      author: { kind: 'owner' },
      text: '@Atlas status?',
      createdAt: 2,
      turns: [],
      remoteAsks: [{ ...ATLAS, requestId, state: 'sent' }]
    }
    groups.store.append(message)
    return message
  }
  const arrive = (requestId: string, answer: string) =>
    orchestration.peerMail.insertPeerMailMessage({
      conversationId: conversation.conversation_id,
      remoteParty: 'orca_session_id:atlas',
      message: {
        id: `msg_${requestId}`,
        from: 'Atlas on Build Box',
        to: botGroupRoomMailAddress(group.id),
        subject: 'Re: question',
        body: answer,
        threadId: requestId,
        payload: JSON.stringify({ requestId, botAnswer: { answers: 'your question' } })
      }
    })
  const unread = () => orchestration.inbox.getUnreadMessages(botGroupRoomMailAddress(group.id))
  return { orchestration, db, groups, group, ask, arrive, unread }
}

describe('remote answer team events', () => {
  it('projects one completed reply attributed to the remote seat and makes it visible to a local seat', () => {
    const { orchestration, groups, group, ask, arrive } = room()
    ask('post-1', 'q-1')
    orchestration.ensureTeamMemberCursor({
      groupId: group.id,
      memberId: LOCAL.sessionId,
      botId: LOCAL.botId,
      roomId: '',
      migrationBaselineSeq: 1,
      now: 1
    })
    const inserted = arrive('q-1', 'Green on main.')
    expect(inserted.duplicate).toBe(false)
    remoteRoomMailArrived(groups, group.id)
    const events = orchestration.listTeamEvents(group.id)
    expect(events.map((event) => event.kind)).toEqual(['message.posted', 'message.reply_completed'])
    const answer = events[1]!
    expect(answer).toMatchObject({
      groupId: group.id,
      roomId: '',
      kind: 'message.reply_completed',
      actor: { kind: 'remote', id: 'remote:env-s:bot-0', name: 'Atlas (Build Box)' },
      entityKind: 'message',
      entityId: 'post-1',
      entityRevision: 2,
      payloadVersion: 1,
      sourceKind: 'remote-answer',
      sourceKey: 'remote-answer:post-1:q-1'
    })
    expect(answer.payload).toMatchObject({
      messageId: 'post-1',
      requestId: 'q-1',
      environmentId: 'env-s',
      botId: 'bot-0',
      botName: 'Atlas',
      computer: 'Build Box',
      requester: { kind: 'owner' },
      replyKind: 'answer',
      reply: 'Green on main.',
      postReplyChars: 'Green on main.'.length,
      sourceMailId: 'msg_q-1'
    })
    expect(Number.isFinite(answer.createdAt)).toBe(true)
    expect(answer.createdAt).toBeGreaterThan(0)
    expect(groups.store.message('post-1')?.remoteAsks?.[0]).toMatchObject({
      state: 'sent',
      reply: { kind: 'answer', text: 'Green on main.' }
    })
    const batch = orchestration.prepareTeamMemberBatch({
      operationId: 'wake-local',
      groupId: group.id,
      memberId: LOCAL.sessionId,
      now: 2
    })
    expect(batch).toMatchObject({ state: 'prepared', fromSeq: 2, throughSeq: answer.seq })
    expect(batch.contextText).toContain('[2] message.reply_completed · Atlas (Build Box)')
    expect(batch.contextText).toContain('Green on main.')
    expect(batch.contextText).not.toContain('message.posted')
    const answeredAsk = groups.store.message('post-1')!.remoteAsks![0]!
    const retry = orchestration.appendTeamEvent(
      remoteAnswerEventInput({
        message: groups.store.message('post-1')!,
        ask: answeredAsk,
        answerBody: 'Green on main.',
        sourceMailId: 'msg_q-1',
        createdAt: answer.createdAt
      })
    )
    expect(retry.created).toBe(false)
    expect(retry.event.seq).toBe(answer.seq)
    remoteRoomMailArrived(groups, group.id)
    expect(
      orchestration.listTeamEvents(group.id).filter((event) => event.sourceKind === 'remote-answer')
    ).toHaveLength(1)
  })

  it('keeps a full mail answer and its room scope even when the post copy is shortened', () => {
    const orchestration = new OrchestrationDb(':memory:')
    databases.push(orchestration)
    const ask: BotGroupRemoteAsk = {
      ...ATLAS,
      requestId: 'q-long',
      state: 'sent',
      reply: { kind: 'answer', text: 'saved prefix', truncated: true }
    }
    const message: BotGroupMessage = {
      id: 'post-thread',
      groupId: 'group-1',
      sequence: 1,
      threadId: 'bot-group-thread-1',
      author: { kind: 'owner' },
      text: 'thread question',
      createdAt: 3,
      turns: [],
      remoteAsks: [ask]
    }
    const input = remoteAnswerEventInput({
      message,
      ask,
      answerBody: 'full mail answer',
      sourceMailId: 'mail-long',
      createdAt: 4
    })
    expect(input).toMatchObject({
      roomId: 'bot-group-thread-1',
      kind: 'message.reply_completed',
      sourceKey: 'remote-answer:post-thread:q-long'
    })
    expect(input.payload).toMatchObject({
      reply: 'full mail answer',
      postReplyTruncated: true,
      postReplyChars: 'saved prefix'.length,
      sourceMailId: 'mail-long'
    })
    const first = orchestration.appendTeamEvent(input)
    const retry = orchestration.appendTeamEvent(input)
    expect(first.created).toBe(true)
    expect(retry).toMatchObject({ created: false, event: { seq: first.event.seq } })
  })

  it('rolls the post answer back with its event failure and stores both on retry', () => {
    const { orchestration, db, groups, group, ask, arrive, unread } = room()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      ask('post-1', 'q-1')
      db.exec(
        "CREATE TRIGGER reject_remote_answer BEFORE INSERT ON team_events WHEN NEW.kind = 'message.reply_completed' BEGIN SELECT RAISE(ABORT, 'event write failed'); END;"
      )
      arrive('q-1', 'Green on main.')
      remoteRoomMailArrived(groups, group.id)
      expect(groups.store.message('post-1')?.remoteAsks?.[0].reply).toBeUndefined()
      expect(unread()).toHaveLength(1)
      expect(orchestration.listTeamEvents(group.id).map((event) => event.kind)).toEqual([
        'message.posted'
      ])
      db.exec('DROP TRIGGER reject_remote_answer')
      remoteRoomMailArrived(groups, group.id)
      expect(groups.store.message('post-1')?.remoteAsks?.[0].reply).toEqual({
        kind: 'answer',
        text: 'Green on main.'
      })
      expect(unread()).toEqual([])
      expect(orchestration.listTeamEvents(group.id).map((event) => event.kind)).toEqual([
        'message.posted',
        'message.reply_completed'
      ])
    } finally {
      warn.mockRestore()
    }
  })
})
