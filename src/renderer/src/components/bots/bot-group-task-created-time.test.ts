import { describe, expect, it } from 'vitest'
import { formatBotGroupTaskCreatedAt } from './bot-group-task-created-time'

describe('task creation time', () => {
  it('always shows the full local date and time, with seconds in the tooltip', () => {
    const at = new Date(2026, 11, 26, 0, 11, 38).getTime()
    expect(formatBotGroupTaskCreatedAt(at)).toMatchObject({ label: '2026-12-26 00:11' })
    expect(formatBotGroupTaskCreatedAt(at)?.title).toBe('创建时间：2026-12-26 00:11:38')
    expect(formatBotGroupTaskCreatedAt(at)?.dateTime).toBe(new Date(at).toISOString())
    expect(formatBotGroupTaskCreatedAt(Number.NaN)).toBeNull()
  })
})
