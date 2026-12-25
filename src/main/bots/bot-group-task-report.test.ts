import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { BotGroupRuntime } from './bot-group-runtime'
import { appendBotGroupTaskReport, formatBotGroupTaskReport } from './bot-group-task-report'

const bot = {
  id: 'bot-codex',
  name: 'Codex',
  avatar: null,
  avatarColor: null,
  avatarOutfit: null,
  agent: 'codex'
} as unknown as Bot
const task = {
  id: 'task-1',
  groupId: 'group-1',
  revision: 3,
  title: 'WP-B 管理后台与手机端反馈入口',
  description: '',
  status: 'in_progress' as const,
  assigneeBotId: 'bot-codex',
  progress: 10,
  weight: 1,
  priority: 'normal' as const,
  parentTaskId: 'parent-1',
  createdAt: 1,
  updatedAt: 2
}
const group = { id: 'group-1', name: '工程小组', members: [] } as never

describe('group task reports', () => {
  it('formats visible assignment and progress reports with task identity and current percentage', () => {
    expect(
      formatBotGroupTaskReport({ kind: 'assigned', task, actorName: 'DS', assigneeName: 'Codex' })
    ).toContain('已将「WP-B 管理后台与手机端反馈入口」分配给 Codex')
    const report = formatBotGroupTaskReport({ kind: 'progress', task, actorName: 'Codex' })
    expect(report).toContain('Codex：WP-B 管理后台与手机端反馈入口')
    expect(report).toContain('进行中 · 进度：10% · revision 3')
    expect(report).toContain('task-1')
  })

  it('appends a bot-authored reply once per task revision and notifies the room', () => {
    const saved = new Map<string, unknown>()
    const append = vi.fn((message: { id: string }) => {
      saved.set(message.id, message)
      return message
    })
    const changed = vi.fn()
    const groups = {
      store: { message: (id: string) => saved.get(id), append },
      changed
    } as unknown as BotGroupRuntime
    const input = {
      groups,
      group,
      bot,
      sessionId: 'bot-group-member-codex',
      task,
      kind: 'progress' as const
    }
    expect(appendBotGroupTaskReport(input)).toBe(true)
    expect(appendBotGroupTaskReport(input)).toBe(false)
    expect(append).toHaveBeenCalledTimes(1)
    expect(changed).toHaveBeenCalledWith('group-1')
    const message = append.mock.calls[0]![0] as unknown as {
      author: unknown
      text: string
      turns: { reply: string; outcome: string; botName: string; sessionId: string }[]
    }
    expect(message.author).toEqual({ kind: 'bot', id: 'bot-codex', name: 'Codex' })
    expect(message.turns[0]).toMatchObject({
      reply: expect.stringContaining('〔任务进度上报〕'),
      outcome: 'success',
      botName: 'Codex',
      sessionId: 'bot-group-member-codex'
    })
  })
})
