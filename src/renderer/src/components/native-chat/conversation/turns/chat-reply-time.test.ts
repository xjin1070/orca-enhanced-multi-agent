import { describe, expect, it } from 'vitest'
import { formatChatReplyTime } from './chat-reply-time'

describe('chat reply time labels', () => {
  it('shows local HH:mm for replies from today and keeps the date for older messages', () => {
    const now = new Date(2026, 11, 26, 21, 5, 0).getTime()
    const today = new Date(2026, 11, 26, 20, 53, 7).getTime()
    expect(formatChatReplyTime(today, now)).toMatchObject({ label: '20:53' })
    expect(formatChatReplyTime(today, now)?.title).toContain('20:53:07')
    expect(formatChatReplyTime(today, now)?.dateTime).toBe(new Date(today).toISOString())
    const earlier = new Date(2026, 0, 5, 8, 9, 0).getTime()
    expect(formatChatReplyTime(earlier, now)?.label).toBe('01-05 08:09')
    const previousYear = new Date(2025, 11, 31, 23, 59, 0).getTime()
    expect(formatChatReplyTime(previousYear, now)?.label).toBe('2025-12-31 23:59')
    expect(formatChatReplyTime(Number.NaN, now)).toBeNull()
  })
})
