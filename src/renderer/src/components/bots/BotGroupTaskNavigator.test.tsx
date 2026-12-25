// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BotGroupTaskNavigator } from './BotGroupTaskNavigator'
import {
  botGroupTaskAnchors,
  latestBotGroupTaskAnchor,
  type BotGroupTaskAnchor
} from './bot-group-task-anchors'

afterEach(cleanup)

const anchor = (id: string, working = false): BotGroupTaskAnchor => ({
  operationId: id,
  messageId: `message-${id}`,
  botId: `bot-${id}`,
  botName: id.toUpperCase(),
  working
})

describe('group Agent task anchors', () => {
  it('orders Agent turns chronologically and prefers the newest live turn over later settled turns', () => {
    const running = [{ body: { kind: 'turn', state: 'running' } }]
    const sessions = new Map([
      [
        'session-live',
        {
          groupTurnItems: (operationId: string) => (operationId === 'live' ? running : [])
        }
      ]
    ])
    const messages = [
      {
        id: 'message-1',
        turns: [
          {
            operationId: 'done',
            sessionId: 'session-live',
            botId: 'ds',
            botName: 'DS',
            reply: '完成了',
            outcome: 'success'
          }
        ]
      },
      {
        id: 'message-2',
        turns: [{ operationId: 'live', sessionId: 'session-live', botId: 'qwen', botName: 'Qwen' }]
      },
      {
        id: 'message-3',
        turns: [
          {
            operationId: 'later',
            sessionId: 'session-live',
            botId: 'spec',
            botName: '规格起草',
            reply: '已完成',
            outcome: 'success'
          }
        ]
      }
    ]
    const anchors = botGroupTaskAnchors(messages as never, sessions as never)
    expect(anchors.map((value) => value.operationId)).toEqual(['done', 'live', 'later'])
    expect(anchors.map((value) => value.working)).toEqual([false, true, false])
    expect(latestBotGroupTaskAnchor(anchors)?.operationId).toBe('live')
    expect(latestBotGroupTaskAnchor(anchors.slice(0, 1))).toBeUndefined()
    expect(latestBotGroupTaskAnchor(anchors.filter((anchor) => !anchor.working))).toBeUndefined()
    expect(latestBotGroupTaskAnchor([])).toBeUndefined()
  })
})

describe('BotGroupTaskNavigator', () => {
  it('locates the newest running Agent and steps only through running tasks with gray disabled boundaries', () => {
    const onNavigate = vi.fn(() => true)
    render(
      <BotGroupTaskNavigator
        anchors={[
          anchor('older-running', true),
          anchor('older-done'),
          anchor('middle-running', true),
          anchor('newest-running', true),
          anchor('newer-done')
        ]}
        onNavigate={onNavigate}
      />
    )
    expect(screen.queryByRole('button', { name: '上一个 Agent 任务' })).toBeNull()
    expect(screen.queryByRole('button', { name: '下一个 Agent 任务' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '定位到最近运行中的 Agent 任务' }))
    expect(onNavigate).toHaveBeenLastCalledWith('newest-running')
    const up = screen.getByRole('button', { name: '上一个 Agent 任务' }) as HTMLButtonElement
    const down = screen.getByRole('button', { name: '下一个 Agent 任务' }) as HTMLButtonElement
    expect(up.disabled).toBe(false)
    expect(down.disabled).toBe(true)
    expect(down.className).toContain('disabled:text-muted-foreground/30')
    fireEvent.click(up)
    expect(onNavigate).toHaveBeenLastCalledWith('middle-running')
    expect(up.disabled).toBe(false)
    expect(down.disabled).toBe(false)
    fireEvent.click(up)
    expect(onNavigate).toHaveBeenLastCalledWith('older-running')
    expect(up.disabled).toBe(true)
    expect(down.disabled).toBe(false)
    fireEvent.click(down)
    expect(onNavigate).toHaveBeenLastCalledWith('middle-running')
    fireEvent.click(down)
    expect(onNavigate).toHaveBeenLastCalledWith('newest-running')
    expect(onNavigate).toHaveBeenCalledTimes(5)
    expect(onNavigate.mock.calls.flat()).not.toContain('older-done')
    expect(onNavigate.mock.calls.flat()).not.toContain('newer-done')
  })

  it('stays disabled when every Agent task has settled and ignores settled turns beside one running task', () => {
    const onNavigate = vi.fn(() => true)
    const view = render(
      <BotGroupTaskNavigator
        anchors={[anchor('completed'), anchor('failed'), anchor('canceled')]}
        onNavigate={onNavigate}
      />
    )
    const locate = screen.getByRole('button', {
      name: '定位到最近运行中的 Agent 任务'
    }) as HTMLButtonElement
    expect(locate.disabled).toBe(true)
    fireEvent.click(locate)
    expect(onNavigate).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: '上一个 Agent 任务' })).toBeNull()

    view.rerender(
      <BotGroupTaskNavigator
        anchors={[anchor('completed'), anchor('only-running', true), anchor('newer-done')]}
        onNavigate={onNavigate}
      />
    )
    fireEvent.click(locate)
    expect(onNavigate).toHaveBeenLastCalledWith('only-running')
    expect(
      (screen.getByRole('button', { name: '上一个 Agent 任务' }) as HTMLButtonElement).disabled
    ).toBe(true)
    expect(
      (screen.getByRole('button', { name: '下一个 Agent 任务' }) as HTMLButtonElement).disabled
    ).toBe(true)
  })
})
