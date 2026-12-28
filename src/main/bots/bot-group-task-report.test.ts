import { describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { BotGroupRuntime } from './groups/bot-group-runtime'
import {
  appendBotGroupTaskReport,
  appendBotGroupTaskReviewReport,
  formatBotGroupTaskReport
} from './bot-group-task-report'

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

  it('publishes the complete Markdown acceptance report and attached artifacts as one group reply', () => {
    const append = vi.fn((message: { id: string }) => message)
    const changed = vi.fn()
    const groups = {
      store: { message: vi.fn(), append },
      changed
    } as unknown as BotGroupRuntime
    const delivery = [
      '## 交付物',
      '- 统一异常映射模块及三类回归用例',
      '',
      '## 验证结果',
      '```text',
      '8 passed (8 tests)',
      '```',
      '',
      '## 剩余风险',
      '旧版错误码映射保持兼容。'
    ].join('\n')
    const message = appendBotGroupTaskReviewReport({
      groups,
      group,
      bot,
      sessionId: 'bot-group-member-codex',
      task: { ...task, status: 'review', progress: 100, revision: 7 },
      delivery,
      artifacts: [
        { path: 'D:\\work\\delivery\\report.md', kind: 'file' },
        { path: 'D:\\work\\delivery\\screenshots', kind: 'directory' },
        { path: 'https://example.test/run/42', kind: 'url' }
      ]
    })
    const reply = message.turns[0]!.reply ?? ''
    expect(message.id).toBe('task-review:task-1:7')
    expect(reply).toContain('**交付内容与验证结果**')
    expect(reply).toContain('## 交付物')
    expect(reply).toContain('8 passed (8 tests)')
    expect(reply).toContain('**关联文件与链接**')
    expect(reply).toContain('- 文件：`D:\\work\\delivery\\report.md`')
    expect(reply).toContain('- 目录：`D:\\work\\delivery\\screenshots`')
    expect(reply).toContain('- 链接：`https://example.test/run/42`')
    expect(reply).toContain('任务 ID：task-1 · revision 7 · 进度 100%')
    expect(changed).toHaveBeenCalledWith('group-1')
  })
})
