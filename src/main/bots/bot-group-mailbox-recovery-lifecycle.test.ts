import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  AgentJournalRenderItem,
  AgentJournalTurnItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runtimeBotGroups } from './groups/bot-group-runtime'
import { resumeBotGroupReplies } from './groups/bot-group-latest'

const journal = vi.hoisted(() => vi.fn())
vi.mock('./hosts/bot-structured-host', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  requireStructuredHost: async () => ({
    journalReads: () => ({ operationWindow: journal })
  })
}))

const GROUP = 'mailbox-room'
const SESSION = 'bot-group-member-mailbox-scout'
const originalContext = process.env.ORCA_TEAM_CONTEXT_V1
let db: OrchestrationDb | undefined

beforeEach(() => {
  process.env.ORCA_TEAM_CONTEXT_V1 = '1'
  journal.mockReset()
})

afterEach(() => {
  db?.close()
  db = undefined
  if (originalContext === undefined) {
    delete process.env.ORCA_TEAM_CONTEXT_V1
  } else {
    process.env.ORCA_TEAM_CONTEXT_V1 = originalContext
  }
})

function mailboxSnapshot(
  turnId: string,
  end:
    | { state: 'completed'; outcome: 'success'; reply: string }
    | { state: 'completed'; outcome: 'failure' }
    | { state: 'interrupted'; outcome: 'cancellation' }
) {
  const report = `report-${turnId}`
  const turn: AgentJournalTurnItem = {
    kind: 'turn',
    turnId,
    state: end.state,
    outcome: end.outcome,
    userItemId: report,
    startedAt: 5,
    completedAt: 20
  }
  const items: AgentJournalRenderItem[] = [
    { itemId: turnId, revision: 1, sequence: 1, observedAt: 20, body: turn },
    {
      itemId: report,
      revision: 1,
      sequence: 2,
      observedAt: 5,
      turnScope: { kind: 'turn', turnItemId: turnId },
      body: { kind: 'message', role: 'user', blocks: [{ type: 'text', text: 'Mailbox input' }] }
    },
    ...('reply' in end
      ? [
          {
            itemId: `reply-${turnId}`,
            revision: 1,
            sequence: 3,
            observedAt: 20,
            turnScope: { kind: 'turn' as const, turnItemId: turnId },
            body: {
              kind: 'message' as const,
              role: 'assistant' as const,
              blocks: [{ type: 'text' as const, text: end.reply }]
            }
          }
        ]
      : [])
  ]
  return {
    items,
    submissions: [{ clientMessageId: 'mail-op', providerItemId: report, dispatchState: 'accepted' }]
  }
}

it.each([
  {
    label: 'success',
    end: {
      state: 'completed' as const,
      outcome: 'success' as const,
      reply: 'MAILBOX_RECOVERED_OK'
    },
    state: 'completed',
    saved: { reply: 'MAILBOX_RECOVERED_OK', outcome: 'success' },
    triggerAcked: true
  },
  {
    label: 'failure',
    end: { state: 'completed' as const, outcome: 'failure' as const },
    state: 'failed',
    saved: { reply: null, outcome: 'failure' },
    triggerAcked: false
  },
  {
    label: 'cancellation',
    end: { state: 'interrupted' as const, outcome: 'cancellation' as const },
    state: 'abandoned',
    saved: { reply: null, outcome: 'cancellation' },
    triggerAcked: false
  }
])(
  'recovers a non-follow-up mailbox turn ending in $label with a consistent batch verdict',
  async ({ end, state, saved, triggerAcked }) => {
    db = new OrchestrationDb(':memory:')
    const database = db
    const runtime = {
      bots: {
        enabled: () => true,
        list: () => [{ id: 'bot-0', name: 'Scout', avatar: null, agent: 'claude' }]
      },
      getOrchestrationDb: () => database,
      getExistingOrchestrationDbForReceipts: () => database,
      notifyBotGroupsChanged: () => {}
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this recovery test supplies only the journal and room ports used by settlement.
    const groups = runtimeBotGroups(runtime as unknown as OrcaRuntimeService)
    groups.store.put({
      id: GROUP,
      name: 'Mailbox room',
      hostId: 'local',
      revision: 1,
      folder: 'mailbox-room',
      folderWorkspaceId: 'folder-mailbox-room',
      createdAt: 0,
      members: [{ botId: 'bot-0', sessionId: SESSION }],
      replyMode: { kind: 'all' }
    })
    const seed = database.appendTeamEvent({
      eventId: 'mailbox-seed',
      groupId: GROUP,
      roomId: null,
      kind: 'message.posted',
      actor: { kind: 'owner' },
      payload: { text: 'UNREAD_BEFORE_MAILBOX' },
      sourceKind: 'message',
      sourceKey: 'mailbox:seed',
      createdAt: 1
    })
    database.ensureTeamMemberCursor({
      groupId: GROUP,
      memberId: SESSION,
      botId: 'bot-0',
      roomId: '',
      now: 1
    })
    const frozen = database.prepareTeamMemberBatch({
      operationId: 'mail-op',
      groupId: GROUP,
      memberId: SESSION,
      now: 2
    })
    expect(frozen).toMatchObject({ state: 'prepared', fromSeq: 1, throughSeq: seed.event.seq })
    const mailbox = groups.store.append({
      id: 'mail:bot-group-member-mailbox-scout:notice-1',
      groupId: GROUP,
      author: { kind: 'bot', id: 'bot-0', name: 'Scout' },
      text: 'Scout followed up',
      createdAt: 5,
      turns: [
        {
          operationId: 'mail-op',
          botId: 'bot-0',
          botName: 'Scout',
          avatar: null,
          agent: 'claude',
          sessionId: SESSION,
          mailbox: true
        }
      ]
    })
    expect(mailbox.mailFollowUp).toBeUndefined()
    const triggerSeq = database.teamEventSeqForSource('message', `message:${mailbox.id}:posted`)
    expect(triggerSeq).not.toBeNull()
    database.db
      .prepare(
        'INSERT INTO bot_group_reply_intents(reply_order, session_id, turn_id, group_id, thread_id, after_sequence, ended_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        groups.store.reserveReplyOrder(),
        SESSION,
        'wake:mail-op',
        GROUP,
        null,
        mailbox.sequence,
        0
      )
    journal.mockResolvedValueOnce({ snapshot: mailboxSnapshot('turn-mail', end) })
    await resumeBotGroupReplies(groups, () => true)
    const batch = database.getTeamMemberBatch('mail-op')!
    expect(batch).toMatchObject({ state, throughSeq: seed.event.seq })
    expect(groups.store.message(mailbox.id)?.turns[0]).toMatchObject(saved)
    expect(groups.store.pendingReplyIntents(0)).toEqual([])
    expect(database.getTeamMemberCursor(GROUP, SESSION)?.ackedSeq).toBe(
      triggerAcked ? triggerSeq : 0
    )
    if (state !== 'completed') {
      const ownReplySeq = database.teamEventSeqForSource('turn', 'turn:mail-op:completed')
      expect(ownReplySeq).not.toBeNull()
      expect(ownReplySeq).toBeGreaterThan(triggerSeq!)
      expect(
        database.acknowledgeCompletedTeamBatch({
          groupId: GROUP,
          memberId: SESSION,
          operationId: 'mail-op',
          now: 30
        })
      ).toBe(false)
      expect(
        database.acknowledgeDeliveredTeamTrigger({
          groupId: GROUP,
          memberId: SESSION,
          operationId: 'mail-op',
          triggerSeq,
          triggerSourceKey: `message:${mailbox.id}:posted`,
          now: 31
        })
      ).toBe(false)
      expect(database.getTeamMemberCursor(GROUP, SESSION)?.ackedSeq).toBe(0)
      const retry = database.prepareTeamMemberBatch({
        operationId: 'mail-op-retry',
        groupId: GROUP,
        memberId: SESSION,
        now: 32
      })
      expect(retry).toMatchObject({ state: 'prepared', fromSeq: 1, throughSeq: ownReplySeq })
      expect(retry.contextText).toContain('UNREAD_BEFORE_MAILBOX')
      expect(retry.contextText).toContain('Scout followed up')
    }
  }
)
