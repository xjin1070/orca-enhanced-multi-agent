// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { groupBotFilePool, type BotGroupPoolFile } from './bot-group-file-pool'
import { BotGroupFilePool } from './BotGroupFilePool'
import {
  getRevealInFileManagerLabel,
  revealInFileManager
} from '@/lib/files/os-open/reveal-in-file-manager'

vi.mock('@/lib/files/os-open/reveal-in-file-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/files/os-open/reveal-in-file-manager')>()
  return { ...actual, revealInFileManager: vi.fn(async () => undefined) }
})

afterEach(cleanup)

const replyRow = (
  id: string,
  botId: string,
  botName: string,
  operationId: string,
  reply: string
): never =>
  ({
    id: id,
    groupId: 'g',
    sequence: 1,
    createdAt: 1,
    text: '',
    author: { kind: 'bot', id: botId, name: botName },
    detached: true,
    turns: [
      {
        operationId,
        botId,
        botName,
        sessionId: 'session-' + botId,
        agent: 'dsh',
        avatar: null,
        failure: null,
        reply
      }
    ]
  }) as never

it('collects delivered files from every Agent in this room, newest first and deduplicated by path', () => {
  const files = groupBotFilePool(
    [
      replyRow('reply-a', 'ds', 'DS', 'op-ds', '交付 `D:\\work\\report.md`'),
      replyRow(
        'reply-b',
        'qwen',
        'Qwen',
        'op-qwen',
        '生成 `D:\\work\\chart.png`，最终版见 `D:\\work\\report.md`'
      )
    ],
    new Map() as never
  )
  expect(files.map((file) => file.name)).toEqual(['report.md', 'chart.png'])
  expect(files[0]).toMatchObject({
    path: 'D:\\work\\report.md',
    botId: 'qwen',
    botName: 'Qwen',
    operationId: 'op-qwen'
  })
  expect(files[1]).toMatchObject({ botId: 'qwen', botName: 'Qwen' })
})

it('shows the group pool count, file rows and references a chosen file into the composer', async () => {
  const onReference = vi.fn(() => true)
  const files: BotGroupPoolFile[] = [
    {
      path: 'D:\\work\\report.md',
      name: 'report.md',
      botId: 'ds',
      botName: 'DS',
      operationId: 'op-ds',
      messageId: 'reply-a',
      createdAt: 1
    }
  ]
  render(<BotGroupFilePool files={files} contexts={new Map()} onReference={onReference} />)
  const trigger = screen.getByRole('button', { name: '群文件池：1 个文件' })
  expect(trigger.textContent).toContain('文件池')
  fireEvent.click(trigger)
  expect(await screen.findByText('report.md')).toBeTruthy()
  expect(screen.getByText('DS')).toBeTruthy()
  expect(
    (screen.getByRole('button', { name: '预览 report.md' }) as HTMLButtonElement).disabled
  ).toBe(true)
  expect(screen.getByRole('button', { name: '复制 report.md 的路径' })).toBeTruthy()
  expect(screen.getByText('右键：资源管理器').className).toContain('whitespace-nowrap')
  expect(screen.getByText('引用到输入框').className).toContain('whitespace-nowrap')
  fireEvent.click(screen.getByRole('button', { name: '引用 report.md' }))
  expect(onReference).toHaveBeenCalledWith('D:\\work\\report.md')
})

it('opens the same native context menu from a file pool row and reveals it in Explorer', async () => {
  const path = 'D:\\work\\report.md'
  const file: BotGroupPoolFile = {
    path,
    name: 'report.md',
    botId: 'ds',
    botName: 'DS',
    operationId: 'op-ds',
    messageId: 'reply-a',
    createdAt: 1
  }
  const contexts = new Map([
    [
      'ds',
      {
        fileLinkContext: {
          worktreeId: 'folder:ds',
          worktreePath: 'D:\\work',
          runtimeEnvironmentId: null,
          sourceTabId: 'tab'
        },
        runtimeContext: {
          tool: { kind: 'local' },
          worktreeId: 'folder:ds',
          worktreePath: 'D:\\work',
          expectedExecutionHostId: 'local'
        },
        existence: null
      }
    ]
  ])
  render(<BotGroupFilePool files={[file]} contexts={contexts as never} onReference={() => true} />)
  fireEvent.click(screen.getByRole('button', { name: '群文件池：1 个文件' }))
  await screen.findByText('report.md')
  const header = screen.getByText('群文件池')
  fireEvent.pointerDown(header, { button: 2 })
  fireEvent.contextMenu(header)
  expect(document.querySelector('[data-bot-file-pool]')).not.toBeNull()
  const row = document.querySelector('[data-bot-file-pool-item]') as HTMLElement
  fireEvent.pointerDown(row, { button: 2 })
  expect(document.querySelector('[data-bot-file-pool]')).not.toBeNull()
  fireEvent.contextMenu(row)
  const reveal = await screen.findByRole('menuitem', { name: getRevealInFileManagerLabel() })
  expect(document.querySelector('[data-bot-file-pool]')).not.toBeNull()
  fireEvent.click(reveal)
  expect(document.querySelector('[data-bot-file-pool]')).not.toBeNull()
  expect(revealInFileManager).toHaveBeenCalledWith(path, 'local')
  expect(screen.queryByRole('menuitem', { name: '定位到来源回复' })).toBeNull()
})
