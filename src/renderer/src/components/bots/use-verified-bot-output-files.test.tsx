// @vitest-environment happy-dom
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { useVerifiedBotOutputFiles } from './use-verified-bot-output-files'

const callBotRpcMock = vi.fn()
vi.mock('@/lib/bot-hosts', () => ({ callBotRpc: (...args: unknown[]) => callBotRpcMock(...args) }))
const group = { id: 'g1' } as BotGroup
const candidates = [
  { path: '报告.docx', name: '报告.docx' },
  { path: 'not-exist.exe', name: 'not-exist.exe' }
]
beforeEach(() => callBotRpcMock.mockReset())

describe('useVerifiedBotOutputFiles', () => {
  it('shows only backend-confirmed regular files at their resolved absolute paths', async () => {
    callBotRpcMock.mockResolvedValue({
      files: [
        {
          requested: '报告.docx',
          resolvedPath: 'D:\\project\\交付\\报告.docx',
          exists: true,
          isFile: true,
          size: 42
        },
        { requested: 'not-exist.exe', resolvedPath: null, exists: false, isFile: false, size: null }
      ]
    })
    const { result } = renderHook(() =>
      useVerifiedBotOutputFiles({
        group,
        candidates,
        hints: ['D:\\project\\交付'],
        baseDirectories: ['D:\\orca\\bots\\dsbot'],
        working: false
      })
    )
    await waitFor(() =>
      expect(result.current).toEqual([{ path: 'D:\\project\\交付\\报告.docx', name: '报告.docx' }])
    )
    expect(callBotRpcMock).toHaveBeenCalledWith(group, 'bots.outputFiles.verify', {
      groupId: 'g1',
      candidates: ['报告.docx', 'not-exist.exe'],
      hints: ['D:\\project\\交付'],
      baseDirectories: ['D:\\orca\\bots\\dsbot']
    })
  })
  it('waits for the turn to finish and shows nothing when no candidate is confirmed', async () => {
    const view = renderHook(
      ({ working }) =>
        useVerifiedBotOutputFiles({ group, candidates, hints: [], baseDirectories: [], working }),
      { initialProps: { working: true } }
    )
    expect(callBotRpcMock).not.toHaveBeenCalled()
    expect(view.result.current).toEqual([])
    callBotRpcMock.mockResolvedValue({ files: [] })
    view.rerender({ working: false })
    await waitFor(() => expect(callBotRpcMock).toHaveBeenCalledTimes(1))
    expect(view.result.current).toEqual([])
  })
})
