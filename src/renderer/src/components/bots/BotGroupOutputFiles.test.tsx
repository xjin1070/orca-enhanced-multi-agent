// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createNativeChatFileHref } from '../../../../shared/native-chat/file-access/native-chat-href-routing'
import type { NativeChatFileOpener } from '../native-chat/links/actions/use-native-chat-file-link-click'
import { BotGroupOutputFiles } from './BotGroupOutputFiles'
import { copyPathText } from '@/lib/clipboard/copy-path-text'
import {
  getRevealInFileManagerLabel,
  revealInFileManager
} from '@/lib/files/os-open/reveal-in-file-manager'

vi.mock('@/lib/clipboard/copy-path-text', () => ({ copyPathText: vi.fn(async () => true) }))
vi.mock('@/lib/files/os-open/reveal-in-file-manager', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/files/os-open/reveal-in-file-manager')>()
  return { ...actual, revealInFileManager: vi.fn(async () => undefined) }
})

afterEach(cleanup)

describe('BotGroupOutputFiles', () => {
  it('shows one clickable preview card per delivered file and opens it through the member file opener', () => {
    const path = 'D:\\Users\\xjin1\\Desktop\\06_课程设计论文_合册_DS.pdf'
    const href = createNativeChatFileHref(path, 'literal')
    const opener = {
      worktreeId: 'folder:agy',
      worktreePath: 'C:\\Users\\xjin1\\.orca\\bots\\agybot',
      resolvePath: vi.fn(() => path),
      destinationFor: vi.fn((): 'editor' => 'editor'),
      open: vi.fn()
    } satisfies NativeChatFileOpener
    const { container } = render(
      <BotGroupOutputFiles
        files={[{ path, name: '06_课程设计论文_合册_DS.pdf' }]}
        opener={opener}
      />
    )
    expect(container.querySelector('[data-bot-group-output-files]')).toBeTruthy()
    expect(screen.getByText('输出中的文件 · 1')).toBeTruthy()
    expect(screen.getByText('PDF · 点击预览')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /预览 06_课程设计论文_合册_DS\.pdf/ }))
    expect(opener.destinationFor).toHaveBeenCalledWith(href)
    expect(opener.open).toHaveBeenCalledWith(href, { destination: 'editor' })
  })

  it('keeps the cards visible but inert when the member has no file-link context', () => {
    render(
      <BotGroupOutputFiles
        files={[{ path: '/tmp/out/chart.png', name: 'chart.png' }]}
        opener={undefined}
      />
    )
    expect(screen.getByText('PNG · 文件')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('opens a native file context menu with Explorer, copy, reference, preview and locate actions', async () => {
    const path = 'D:\\Users\\xjin1\\Desktop\\report.md'
    const href = createNativeChatFileHref(path, 'literal')
    const opener = {
      worktreeId: 'folder:ds',
      worktreePath: 'C:\\Users\\xjin1\\.orca\\bots\\dsbot',
      resolvePath: vi.fn(() => path),
      destinationFor: vi.fn((): 'editor' => 'editor'),
      open: vi.fn()
    } satisfies NativeChatFileOpener
    const onReference = vi.fn(() => true)
    const onLocate = vi.fn()
    render(
      <BotGroupOutputFiles
        files={[{ path, name: 'report.md' }]}
        opener={opener}
        revealOwner="local"
        onReference={onReference}
        onLocate={onLocate}
      />
    )
    const card = screen.getByRole('button', { name: /预览 report\.md/ })
    fireEvent.contextMenu(card)
    const reference = await screen.findByRole('menuitem', { name: '引用到输入框' })
    fireEvent.click(reference)
    expect(onReference).toHaveBeenCalledWith(path)

    fireEvent.contextMenu(card)
    const reveal = await screen.findByRole('menuitem', { name: getRevealInFileManagerLabel() })
    fireEvent.click(reveal)
    expect(revealInFileManager).toHaveBeenCalledWith(path, 'local')

    fireEvent.contextMenu(card)
    fireEvent.click(await screen.findByRole('menuitem', { name: '复制完整路径' }))
    expect(copyPathText).toHaveBeenCalledWith(path)

    fireEvent.contextMenu(card)
    fireEvent.click(await screen.findByRole('menuitem', { name: '复制文件名' }))
    expect(copyPathText).toHaveBeenCalledWith('report.md')

    fireEvent.contextMenu(card)
    fireEvent.click(await screen.findByRole('menuitem', { name: '定位到来源回复' }))
    expect(onLocate).toHaveBeenCalledTimes(1)

    fireEvent.contextMenu(card)
    fireEvent.click(await screen.findByRole('menuitem', { name: '预览文件' }))
    expect(opener.open).toHaveBeenCalledWith(href, { destination: 'editor' })
  })
})
