import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { BotGroup, BotGroupMessage } from '../../shared/bots/groups/bot-group'
import type { BotGroupTask } from '../../shared/bots/bot-group-collaboration'
import type { BotGroupRuntime } from './groups/bot-group-runtime'
import {
  appendBotGroupTaskDecisionReport,
  appendBotGroupTaskReport,
  appendBotGroupTaskReviewReport
} from './bot-group-task-report'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: this fixture supplies only the Bot identity fields read by the report projection.
const bot = {
  id: 'bot-codex',
  name: 'Codex',
  avatar: null,
  agent: 'codex',
  permissionMode: 'auto'
} as unknown as Bot
const task: BotGroupTask = {
  id: 'task-1',
  groupId: 'group-1',
  revision: 3,
  title: '线程验收',
  description: '',
  status: 'in_progress',
  assigneeBotId: 'bot-codex',
  progress: 40,
  weight: 1,
  priority: 'normal',
  parentTaskId: null,
  createdAt: 1,
  updatedAt: 2
}
const group: BotGroup = {
  id: 'group-1',
  name: '工程小组',
  hostId: 'local',
  revision: 1,
  folder: 'group-folder',
  folderWorkspaceId: 'group-workspace',
  createdAt: 1,
  members: [{ botId: 'bot-main', sessionId: 'main-seat' }],
  threads: [
    {
      id: 'thread-1',
      createdAt: 2,
      members: [{ botId: 'bot-codex', sessionId: 'thread-seat' }]
    }
  ],
  replyMode: { kind: 'mentions' }
}

function fixture() {
  const saved = new Map<string, BotGroupMessage>()
  const append = vi.fn((message: Omit<BotGroupMessage, 'sequence'>) => {
    const stored = { ...message, sequence: saved.size + 1 }
    saved.set(message.id, stored)
    return stored
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the reports only use store.append/message and changed in this unit fixture.
  const groups = {
    store: { message: (id: string) => saved.get(id), append },
    changed: vi.fn()
  } as unknown as BotGroupRuntime
  return { groups, append }
}

describe('synthetic task reports keep their room', () => {
  it('stores progress, decision and review reports by a thread seat in that thread', () => {
    const { groups, append } = fixture()
    const sessionId = 'thread-seat'
    expect(
      appendBotGroupTaskReport({
        groups,
        group,
        bot,
        sessionId,
        task: { ...task, revision: 3, status: 'in_progress' },
        kind: 'progress'
      })
    ).toBe(true)
    expect(
      appendBotGroupTaskReport({
        groups,
        group,
        bot,
        sessionId,
        task: { ...task, revision: 3, status: 'in_progress' },
        kind: 'assigned',
        assigneeName: 'Codex'
      })
    ).toBe(true)
    const decision = appendBotGroupTaskDecisionReport({
      groups,
      group,
      bot,
      sessionId,
      task: { ...task, revision: 4 },
      question: '为什么这样拆分？',
      decision: '先交付可验证的主路径。',
      leadName: 'Lead'
    })
    const review = appendBotGroupTaskReviewReport({
      groups,
      group,
      bot,
      sessionId,
      task: { ...task, revision: 5, status: 'review', progress: 100 },
      delivery: '## 验证\n5 passed'
    })
    expect(append).toHaveBeenCalledTimes(4)
    for (const stored of [
      groups.store.message('task-report:progress:task-1:3')!,
      groups.store.message('task-report:assigned:task-1:3')!,
      decision,
      review
    ]) {
      expect(stored.threadId).toBe('thread-1')
    }
    expect(decision.id).toBe('task-decision:task-1:4')
    expect(review.id).toBe('task-review:task-1:5')
  })

  it('does not invent a thread for a member of the original room', () => {
    const { groups } = fixture()
    appendBotGroupTaskReport({
      groups,
      group,
      bot,
      sessionId: 'main-seat',
      task: { ...task, revision: 6 },
      kind: 'progress'
    })
    const stored = groups.store.message('task-report:progress:task-1:6')!
    expect(stored.threadId).toBeUndefined()
    expect('threadId' in stored).toBe(false)
  })
})
