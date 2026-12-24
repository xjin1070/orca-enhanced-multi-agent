// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BotGroupCollapsedOutput } from './BotGroupCollapsedOutput'
import {
  isBotGroupOutputCollapsed,
  resetBotGroupCollapsedOutputs,
  setBotGroupOutputCollapsed,
  useBotGroupOutputCollapsed
} from './bot-group-collapsed-output'

afterEach(() => {
  cleanup()
  resetBotGroupCollapsedOutputs()
})

function CollapseProbe({ operationId }: { operationId: string }): React.JSX.Element {
  const [collapsed, toggle] = useBotGroupOutputCollapsed(operationId)
  return (
    <button type="button" onClick={toggle}>
      {collapsed ? '已收起' : '展开中'}
    </button>
  )
}

describe('useBotGroupOutputCollapsed', () => {
  it('remembers a folded turn in module state so virtualization remounts keep it folded', () => {
    expect(isBotGroupOutputCollapsed('turn-1')).toBe(false)
    const first = render(<CollapseProbe operationId="turn-1" />)
    fireEvent.click(screen.getByRole('button'))
    expect(isBotGroupOutputCollapsed('turn-1')).toBe(true)
    first.unmount()
    render(<CollapseProbe operationId="turn-1" />)
    expect(screen.getByRole('button').textContent).toBe('已收起')
    setBotGroupOutputCollapsed('turn-1', false)
    expect(isBotGroupOutputCollapsed('turn-1')).toBe(false)
  })
})

describe('BotGroupCollapsedOutput', () => {
  it('shows a one-click compact folded card with summary stats and expands on click', () => {
    const onExpand = vi.fn()
    const { container } = render(
      <BotGroupCollapsedOutput
        botName="Agy"
        summary={{ preview: '当前进度：已完成第4章…', chars: 123, images: 2, tools: 3, files: 2 }}
        onExpand={onExpand}
      />
    )
    expect(container.querySelector('[data-bot-group-output-collapsed]')).toBeTruthy()
    expect(screen.getByText('已收起 Agy 的输出')).toBeTruthy()
    expect(screen.getByText('123 字 · 2 张图片 · 3 次工具调用 · 2 个文件')).toBeTruthy()
    expect(screen.getByText('当前进度：已完成第4章…')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '展开 Agy 的完整输出' }))
    expect(onExpand).toHaveBeenCalledTimes(1)
  })
})
