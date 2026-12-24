// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { BotGroupTracePanel } from './BotGroupTracePanel'
import { BotGroupTraceModeControl } from './BotGroupTraceModeControl'
import { setBotGroupTraceMode } from './bot-group-trace-mode'

function item(itemId: string, body: Record<string, unknown>, sequence = 1): AgentJournalRenderItem {
  return {
    itemId,
    revision: 1,
    sequence,
    observedAt: sequence,
    body
  } as unknown as AgentJournalRenderItem
}

const items = [
  item('reason', {
    kind: 'message',
    role: 'reasoning',
    blocks: [{ type: 'text', text: '先核对第3章再重建合订本' }]
  }),
  item('tool', {
    kind: 'tool-call',
    name: 'Bash',
    input: { command: 'python build_report.py' },
    state: 'running'
  })
]

afterEach(() => {
  cleanup()
  setBotGroupTraceMode('off')
})

describe('BotGroupTracePanel modes', () => {
  it('renders nothing in the default Off mode', () => {
    const { container } = render(<BotGroupTracePanel items={items} />)
    expect(container.innerHTML).toBe('')
  })

  it('renders compact observable steps in Summary mode', () => {
    setBotGroupTraceMode('summary')
    render(<BotGroupTracePanel items={items} />)
    expect(screen.getByText('执行过程')).toBeTruthy()
    expect(screen.getByText('先核对第3章再重建合订本')).toBeTruthy()
    expect(screen.getByText('Bash')).toBeTruthy()
    expect(screen.getByText('python build_report.py')).toBeTruthy()
    expect(screen.getByText('工具 1 · 思考摘要 1 · 1 进行中')).toBeTruthy()
  })

  it('keeps the compact card labelled as Detailed while native rows handle the full trace', () => {
    setBotGroupTraceMode('detailed')
    const { container } = render(<BotGroupTracePanel items={items} />)
    expect(container.querySelector('[data-bot-group-trace="detailed"]')).toBeTruthy()
    expect(screen.getByText('· 下方已展开完整轨迹')).toBeTruthy()
  })
})

describe('BotGroupTracePanel compaction boundary', () => {
  const compaction = {
    key: 'compact-1',
    afterObservableSteps: 2,
    tokensBefore: 56800,
    tokensAfter: 21000,
    idle: false
  }

  it('shows a provider-confirmed compaction boundary even when trace mode is Off, and in Summary counts', () => {
    const { rerender } = render(<BotGroupTracePanel items={[]} compactions={[compaction]} />)
    expect(screen.getByText('上下文已压缩 · 56.8k → 21k tokens')).toBeTruthy()
    expect(screen.getByText(/已显示的 2 个可观察步骤之后/)).toBeTruthy()
    expect(screen.getByText(/底层摘要保留/)).toBeTruthy()
    setBotGroupTraceMode('summary')
    rerender(<BotGroupTracePanel items={items} compactions={[compaction]} />)
    expect(screen.getByText('执行过程')).toBeTruthy()
    expect(screen.getByText('工具 1 · 思考摘要 1 · 1 进行中 · 上下文压缩 1')).toBeTruthy()
  })
})

describe('BotGroupTraceModeControl', () => {
  it('switches persisted preference between Off, Summary and Detailed', () => {
    render(<BotGroupTraceModeControl />)
    const off = screen.getByRole('button', { name: '关闭' })
    const summary = screen.getByRole('button', { name: '摘要' })
    const detailed = screen.getByRole('button', { name: '详细' })
    expect(off.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(summary)
    expect(summary.getAttribute('aria-pressed')).toBe('true')
    expect(window.localStorage.getItem('bgtrace_v1')).toBe('summary')
    fireEvent.click(detailed)
    expect(detailed.getAttribute('aria-pressed')).toBe('true')
    expect(window.localStorage.getItem('bgtrace_v1')).toBe('detailed')
  })
})
