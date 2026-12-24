// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createNativeChatFileHref } from '../../../../shared/native-chat/file-access/native-chat-href-routing'
import type { NativeChatFileOpener } from '../native-chat/links/actions/use-native-chat-file-link-click'
import { BotGroupOutputFiles } from './BotGroupOutputFiles'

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
})
