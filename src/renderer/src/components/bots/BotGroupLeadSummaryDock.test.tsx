// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BotGroupLeadSummaryDock } from './BotGroupLeadSummaryDock'
import { latestBotGroupLeadSummary } from './bot-group-lead-summary'

afterEach(cleanup)

const row = (
  id: string,
  author: { kind: 'owner' } | { kind: 'bot'; id: string; name: string },
  turns: { operationId: string; botId: string; botName: string; reply?: string | null }[]
): never =>
  ({
    id: id,
    groupId: 'g',
    sequence: 1,
    createdAt: 1,
    text: '',
    author: author.kind === 'owner' ? author : { kind: 'bot', id: author.id, name: author.name },
    turns: turns.map((turn) => ({
      ...turn,
      sessionId: 's',
      agent: 'dsh',
      avatar: null,
      failure: null
    }))
  }) as never

it('finds the lead reply from the newest person round even when later member messages follow it', () => {
  const messages = [
    row('owner-old', { kind: 'owner' }, []),
    row('old-reply', { kind: 'bot', id: 'ds', name: 'DS' }, [
      { operationId: 'old', botId: 'ds', botName: 'DS', reply: 'old summary' }
    ]),
    row('owner-new', { kind: 'owner' }, []),
    row('spec-reply', { kind: 'bot', id: 'spec', name: '规格起草' }, [
      { operationId: 'spec', botId: 'spec', botName: '规格起草', reply: 'spec delivered' }
    ]),
    row('lead-reply', { kind: 'bot', id: 'ds', name: 'DS' }, [
      { operationId: 'lead-final', botId: 'ds', botName: 'DS', reply: '最终汇总内容' }
    ]),
    row('later-member', { kind: 'bot', id: 'qwen', name: 'Qwen' }, [
      { operationId: 'later', botId: 'qwen', botName: 'Qwen', reply: 'later acknowledgement' }
    ])
  ]
  expect(latestBotGroupLeadSummary(messages, 'ds')).toEqual({
    operationId: 'lead-final',
    botId: 'ds',
    botName: 'DS',
    text: '最终汇总内容'
  })
  expect(latestBotGroupLeadSummary(messages.slice(0, 4), 'ds')).toBeUndefined()
  expect(latestBotGroupLeadSummary(messages, null)).toBeUndefined()
})

it('shows the full final output in a collapsible dock and locates its original turn', () => {
  const onLocate = vi.fn()
  render(
    <BotGroupLeadSummaryDock
      summary={{
        operationId: 'lead-final',
        botId: 'ds',
        botName: 'DS',
        text: '第一段\n最终交付与验证结果'
      }}
      onLocate={onLocate}
    />
  )
  expect(screen.getByText('主 Agent 最终汇总')).toBeTruthy()
  expect(screen.getByText(/所有 Agent 已结束运行/)).toBeTruthy()
  expect(screen.getByText(/最终交付与验证结果/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '收起主 Agent 最终汇总' }))
  expect(screen.queryByText(/最终交付与验证结果/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '展开主 Agent 最终汇总' }))
  expect(screen.getByText(/最终交付与验证结果/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '定位到主 Agent 最终汇总原文' }))
  expect(onLocate).toHaveBeenCalledWith('lead-final')
})

it('renders the final output as native chat Markdown instead of raw asterisks and backticks', () => {
  const tick = String.fromCharCode(96)
  const text = [
    '**Windows 桌面端（Tauri 2 壳）**',
    '',
    '- 安装包：' + tick + 'T10GastricPlatform_1.4.0_x64-setup.exe' + tick,
    '- 下载：https://t10-gastric.cloud/downloads/T10GastricPlatform_1.4.0_x64-setup.exe'
  ].join('\n')
  render(
    <BotGroupLeadSummaryDock
      summary={{ operationId: 'lead-markdown', botId: 'ds', botName: 'DS', text }}
      onLocate={() => {}}
    />
  )
  const heading = screen.getByText('Windows 桌面端（Tauri 2 壳）')
  expect(heading.tagName).toBe('STRONG')
  const code = screen.getByText('T10GastricPlatform_1.4.0_x64-setup.exe')
  expect(code.tagName).toBe('CODE')
  expect(screen.queryByText(/\*\*Windows/)).toBeNull()
  expect(screen.queryByText(new RegExp(tick + 'T10GastricPlatform'))).toBeNull()
  expect(
    screen.getByRole('link', { name: /T10GastricPlatform_1\.4\.0_x64-setup\.exe/ })
  ).toBeTruthy()
})

it('emphasizes a fresh task completion near the composer until the owner interacts', () => {
  const onAcknowledge = vi.fn()
  render(
    <BotGroupLeadSummaryDock
      summary={{ operationId: 'lead-final', botId: 'ds', botName: 'DS', text: '最终交付' }}
      onLocate={() => {}}
      completed
      onAcknowledge={onAcknowledge}
    />
  )
  const section = document.querySelector('[data-bot-lead-summary]') as HTMLElement
  expect(section.getAttribute('data-bot-lead-completion')).toBe('true')
  expect(section.className).toContain('ring-amber-400/35')
  expect(screen.getByText('任务完成')).toBeTruthy()
  fireEvent.pointerDown(screen.getByText('主 Agent 最终汇总'))
  expect(onAcknowledge).toHaveBeenCalledTimes(1)
})
