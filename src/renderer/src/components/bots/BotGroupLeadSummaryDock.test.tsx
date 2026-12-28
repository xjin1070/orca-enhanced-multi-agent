// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BotGroupLeadSummaryDock, collectBotGroupLeadSummaries } from './BotGroupLeadSummaryDock'
import { latestBotGroupLeadSummary } from './bot-group-lead-summary'

afterEach(() => {
  cleanup()
  window.localStorage.clear()
})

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

it('auto-expands an unseen summary once and starts already-viewed summaries collapsed after remount', () => {
  const summaryA = {
    operationId: 'lead-viewed-a',
    botId: 'ds',
    botName: 'DS',
    text: '已经查看过的最终交付内容'
  }
  const first = render(<BotGroupLeadSummaryDock summary={summaryA} onLocate={() => {}} />)
  expect(first.container.querySelector('[data-bot-lead-summary-body]')?.textContent).toContain(
    '已经查看过的最终交付内容'
  )
  expect(screen.getByRole('button', { name: '收起主 Agent 最终汇总' })).toBeTruthy()

  // Leaving and reopening the conversation must not expand a viewed summary again.
  first.unmount()
  const reopened = render(<BotGroupLeadSummaryDock summary={summaryA} onLocate={() => {}} />)
  expect(reopened.container.querySelector('[data-bot-lead-summary-body]')).toBeNull()
  expect(screen.getByRole('button', { name: '展开主 Agent 最终汇总' })).toBeTruthy()

  // Expanding it manually is temporary; the next mount still defaults to collapsed.
  fireEvent.click(screen.getByRole('button', { name: '展开主 Agent 最终汇总' }))
  expect(reopened.container.querySelector('[data-bot-lead-summary-body]')).not.toBeNull()
  reopened.unmount()
  const reopenedAgain = render(<BotGroupLeadSummaryDock summary={summaryA} onLocate={() => {}} />)
  expect(reopenedAgain.container.querySelector('[data-bot-lead-summary-body]')).toBeNull()

  // A different, never-seen final summary still opens automatically.
  reopenedAgain.unmount()
  const unseen = render(
    <BotGroupLeadSummaryDock
      summary={{
        operationId: 'lead-unseen-b',
        botId: 'ds',
        botName: 'DS',
        text: '新一轮尚未查看的最终汇总'
      }}
      onLocate={() => {}}
    />
  )
  expect(unseen.container.querySelector('[data-bot-lead-summary-body]')?.textContent).toContain(
    '新一轮尚未查看的最终汇总'
  )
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

it('collects each selected lead latest reply in pick order and skips leads without a current-round reply', () => {
  const messages = [
    row('owner-old', { kind: 'owner' }, []),
    row('old-lead', { kind: 'bot', id: 'ds', name: 'DS' }, [
      { operationId: 'old-ds', botId: 'ds', botName: 'DS', reply: '旧一轮的汇总' }
    ]),
    row('owner-new', { kind: 'owner' }, []),
    row('ds-reply', { kind: 'bot', id: 'ds', name: 'DS' }, [
      { operationId: 'ds-older', botId: 'ds', botName: 'DS', reply: 'DS 较早回复' },
      { operationId: 'ds-final', botId: 'ds', botName: 'DS', reply: 'DS 最终结论' }
    ]),
    row('spec-reply', { kind: 'bot', id: 'spec', name: '规格起草' }, [
      { operationId: 'spec', botId: 'spec', botName: '规格起草', reply: '协同成员的回复' }
    ]),
    row('codex-reply', { kind: 'bot', id: 'codex', name: 'Codex' }, [
      { operationId: 'codex-final', botId: 'codex', botName: 'Codex', reply: 'Codex 最终结论' }
    ]),
    row('later-member', { kind: 'bot', id: 'qwen', name: 'Qwen' }, [
      { operationId: 'later', botId: 'qwen', botName: 'Qwen', reply: 'after the lead' }
    ])
  ]
  expect(collectBotGroupLeadSummaries(messages, ['ds', 'codex', 'ghost', 'ds'])).toEqual([
    { operationId: 'ds-final', botId: 'ds', botName: 'DS', text: 'DS 最终结论' },
    { operationId: 'codex-final', botId: 'codex', botName: 'Codex', text: 'Codex 最终结论' }
  ])
  expect(collectBotGroupLeadSummaries(messages, [])).toEqual([])
})

it('shows, switches and aggregates several lead summaries while keeping each locate target', () => {
  const summaries = [
    {
      operationId: 'lead-ds',
      botId: 'ds',
      botName: 'DS',
      text: 'DS 独立结论：采用方案甲。\n分歧：缓存策略'
    },
    {
      operationId: 'lead-codex',
      botId: 'codex',
      botName: 'Codex',
      text: 'Codex 独立结论：采用方案乙。\n交叉核验：已核对甲的风险'
    }
  ]
  const onLocate = vi.fn()
  render(<BotGroupLeadSummaryDock summaries={summaries} onLocate={onLocate} />)
  const dock = document.querySelector('[data-bot-lead-summary]') as HTMLElement
  expect(dock.getAttribute('data-bot-lead-summary-count')).toBe('2')
  expect(dock.getAttribute('data-bot-lead-summary-bots')).toBe('ds,codex')
  expect(dock.getAttribute('data-bot-lead-summary-turn')).toBe('lead-ds')
  expect(dock.getAttribute('data-bot-lead-view')).toBe('all')
  expect(screen.getByText('多主协同 · 2 位')).toBeTruthy()
  expect(screen.getByText(/DS、Codex · 所有 Agent 已结束运行/)).toBeTruthy()
  expect(screen.getByText(/DS 独立结论：采用方案甲/)).toBeTruthy()
  expect(screen.getByText(/Codex 独立结论：采用方案乙/)).toBeTruthy()
  expect(dock.querySelectorAll('[data-bot-lead-summary-item]')).toHaveLength(2)
  expect(screen.getByRole('button', { name: '全部汇总' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('button', { name: 'DS' }).getAttribute('aria-pressed')).toBe('false')
  expect(screen.getByRole('button', { name: 'Codex' }).getAttribute('aria-pressed')).toBe('false')
  expect(screen.queryByRole('button', { name: '定位到主 Agent 最终汇总原文' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '定位到 Codex 的最终汇总原文' }))
  expect(onLocate).toHaveBeenLastCalledWith('lead-codex')
  fireEvent.click(screen.getByRole('button', { name: 'DS' }))
  expect(dock.getAttribute('data-bot-lead-view')).toBe('lead-ds')
  expect(screen.getByRole('button', { name: 'DS' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByText(/DS 独立结论：采用方案甲/)).toBeTruthy()
  expect(screen.queryByText(/Codex 独立结论：采用方案乙/)).toBeNull()
  expect(dock.querySelector('[data-bot-lead-summary-aggregate]')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '定位到 DS 的最终汇总原文' }))
  expect(onLocate).toHaveBeenLastCalledWith('lead-ds')
  fireEvent.click(screen.getByRole('button', { name: 'Codex' }))
  expect(dock.getAttribute('data-bot-lead-view')).toBe('lead-codex')
  expect(screen.getByText(/Codex 独立结论：采用方案乙/)).toBeTruthy()
  expect(screen.queryByText(/DS 独立结论：采用方案甲/)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '定位到 Codex 的最终汇总原文' }))
  expect(onLocate).toHaveBeenLastCalledWith('lead-codex')
  fireEvent.click(screen.getByRole('button', { name: '全部汇总' }))
  expect(dock.getAttribute('data-bot-lead-view')).toBe('all')
  expect(screen.getByText(/DS 独立结论：采用方案甲/)).toBeTruthy()
  expect(screen.getByText(/Codex 独立结论：采用方案乙/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '收起主 Agent 最终汇总' }))
  expect(dock.querySelector('[data-bot-lead-summary-body]')).toBeNull()
  expect(screen.queryByRole('button', { name: '全部汇总' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '展开主 Agent 最终汇总' }))
  expect(dock.getAttribute('data-bot-lead-view')).toBe('all')
  expect(screen.getByText(/Codex 独立结论：采用方案乙/)).toBeTruthy()
})

it('auto-expands multi-lead summaries, remembers every lead summary as viewed, and acknowledges completion once', () => {
  const summaries = [
    { operationId: 'multi-view-a', botId: 'ds', botName: 'DS', text: 'DS 汇总正文' },
    { operationId: 'multi-view-b', botId: 'codex', botName: 'Codex', text: 'Codex 汇总正文' }
  ]
  const onAcknowledge = vi.fn()
  const first = render(
    <BotGroupLeadSummaryDock
      summaries={summaries}
      onLocate={() => {}}
      completed
      onAcknowledge={onAcknowledge}
    />
  )
  const dock = first.container.querySelector('[data-bot-lead-summary]') as HTMLElement
  expect(dock.getAttribute('data-bot-lead-completion')).toBe('true')
  expect(screen.getByText('任务完成')).toBeTruthy()
  expect(first.container.querySelector('[data-bot-lead-summary-body]')?.textContent).toContain(
    'DS 汇总正文'
  )
  fireEvent.pointerDown(screen.getByText('主 Agent 最终汇总'))
  expect(onAcknowledge).toHaveBeenCalledTimes(1)
  first.unmount()
  const reopened = render(<BotGroupLeadSummaryDock summaries={summaries} onLocate={() => {}} />)
  expect(reopened.container.querySelector('[data-bot-lead-summary-body]')).toBeNull()
  expect(screen.getByRole('button', { name: '展开主 Agent 最终汇总' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: '展开主 Agent 最终汇总' }))
  expect(reopened.container.querySelector('[data-bot-lead-summary-body]')?.textContent).toContain(
    'Codex 汇总正文'
  )
})
