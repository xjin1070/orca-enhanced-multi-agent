import { describe, expect, it } from 'vitest'
import {
  deterministicTeamDigest,
  hydrateTeamContext,
  TEAM_CONTEXT_DEFAULT_BUDGET,
  TEAM_DIGEST_PREVIEW_MAX_CHARS
} from './team-context-hydration'
import type { TeamEvent } from './team-context-types'

function event(seq: number, options: Partial<TeamEvent> = {}): TeamEvent {
  return {
    seq,
    eventId: `evt-${seq}`,
    groupId: 'g1',
    roomId: null,
    kind: 'message.posted',
    actor: { kind: 'owner' },
    payloadVersion: 1,
    payload: { text: `event ${seq}` },
    sourceKind: 'message',
    sourceKey: `message:${seq}`,
    createdAt: seq,
    ...options
  }
}

function hydrate(events: readonly TeamEvent[], budgetChars = TEAM_CONTEXT_DEFAULT_BUDGET) {
  let fromSeq = Number.POSITIVE_INFINITY
  let throughSeq = Number.NEGATIVE_INFINITY
  for (const item of events) {
    if (item.seq < fromSeq) {
      fromSeq = item.seq
    }
    if (item.seq > throughSeq) {
      throughSeq = item.seq
    }
  }
  return hydrateTeamContext({
    events,
    fromSeq: Number.isFinite(fromSeq) ? fromSeq : 1,
    throughSeq: Number.isFinite(throughSeq) ? throughSeq : 0,
    memberId: 'seat-a',
    groupId: 'g1',
    budgetChars,
    now: 42
  })
}

function digestSection(contextText: string): string {
  const openMarker = 'generator="deterministic-v1">\n'
  const start = contextText.indexOf(openMarker)
  expect(start).toBeGreaterThanOrEqual(0)
  const bodyStart = start + openMarker.length
  const end = contextText.indexOf('\n</team_prefix_summary>', bodyStart)
  expect(end).toBeGreaterThan(bodyStart)
  return contextText.slice(bodyStart, end)
}

function rawTailSection(contextText: string): string {
  const marker = '--- complete original tail begins after the summarized prefix ---\n'
  const start = contextText.indexOf(marker)
  if (start === -1) {
    return ''
  }
  return contextText.slice(start + marker.length, contextText.lastIndexOf('\n</team_context>'))
}

describe('team context hydration digest quality', () => {
  it('keeps a bounded readable excerpt of a 50k-character event in both context and persisted summary', () => {
    const prefix = '开头-关键结论 '
    const hugeText = `${prefix + 'A'.repeat(50_000)} 尾部不应进入摘要`
    const events = [
      event(1, { eventId: 'evt-huge', payload: { text: hugeText } }),
      event(2, { payload: { text: 'second' } }),
      event(3, { payload: { text: 'third' } })
    ]
    const result = hydrate(events, 3000)
    expect(result.contextText.length).toBeLessThanOrEqual(3000)
    expect(result.summaryThroughSeq).toBe(1)
    expect(result.rawCount).toBe(2)
    expect(result.summary?.coveredCount).toBe(1)
    expect(result.summary?.throughSeq).toBe(1)
    expect(result.summary?.generator).toBe('deterministic-v1')

    const digest = digestSection(result.contextText)
    expect(digest).toContain(`[1] message.posted#evt-huge · owner :: ${prefix}`)
    expect(digest).toContain('A'.repeat(200))
    expect(digest).not.toContain('A'.repeat(TEAM_DIGEST_PREVIEW_MAX_CHARS))
    expect(digest).not.toContain('尾部不应进入摘要')
    expect(digest).toContain('…')

    const tail = rawTailSection(result.contextText)
    expect(tail).toContain('[2] message.posted · owner :: {"text":"second"}')
    expect(tail).toContain('[3] message.posted · owner :: {"text":"third"}')
    expect(tail).not.toContain('A'.repeat(50))

    const persisted = result.summary?.summary ?? ''
    expect(persisted).toContain(`[1] message.posted#evt-huge · owner :: ${prefix}`)
    expect(persisted).toContain('A'.repeat(200))
    expect(persisted).not.toContain('A'.repeat(TEAM_DIGEST_PREVIEW_MAX_CHARS))
    expect(persisted).not.toContain('尾部不应进入摘要')
    expect(persisted.length).toBeLessThan(2000)
  })

  it('keeps every one of 65 events readable under a tight 3000-character budget instead of an inventory-only digest', () => {
    const events = Array.from({ length: 65 }, (_, index) => {
      const seq = index + 1
      const marker = `m${String(seq).padStart(2, '0')}`
      return event(seq, {
        eventId: `e${seq}`,
        payload: { i: seq, text: `${marker} ${'x'.repeat(400)}` }
      })
    })
    const result = hydrate(events, 3000)
    expect(result.contextText.length).toBeLessThanOrEqual(3000)
    expect(result.summaryThroughSeq).toBeGreaterThanOrEqual(1)
    expect(result.summaryThroughSeq).toBeLessThan(65)
    expect(result.rawCount).toBe(65 - result.summaryThroughSeq)
    expect(result.summary?.coveredCount).toBe(result.summaryThroughSeq)

    const digest = digestSection(result.contextText)
    const digestLines = digest.split('\n')
    expect(digestLines).toHaveLength(result.summaryThroughSeq)
    for (let seq = 1; seq <= result.summaryThroughSeq; seq++) {
      const marker = `m${String(seq).padStart(2, '0')}`
      const line = digestLines[seq - 1]!
      expect(line.startsWith(`[${seq}]`)).toBe(true)
      expect(line).toContain(`message.posted#e${seq}`)
      expect(line).toContain('owner')
      expect(line).toContain(marker)
      expect(line.endsWith('…')).toBe(true)
      expect(line).not.toContain('digest omitted')
    }
    expect(digest).not.toContain('Inventory: message.posted=65')

    const tail = rawTailSection(result.contextText)
    for (let seq = result.summaryThroughSeq + 1; seq <= 65; seq++) {
      expect(tail).toContain(
        `[${seq}] message.posted · owner :: ${JSON.stringify(events[seq - 1]!.payload)}`
      )
    }
    expect(tail).toContain('[65] message.posted')

    const persisted = result.summary?.summary ?? ''
    const persistedLines = persisted.split('\n').filter((line) => line.startsWith('['))
    expect(persistedLines).toHaveLength(result.summaryThroughSeq)
    for (let seq = 1; seq <= result.summaryThroughSeq; seq++) {
      const marker = `m${String(seq).padStart(2, '0')}`
      const line = persistedLines[seq - 1]!
      expect(line).toContain(`[${seq}] message.posted#e${seq} · owner :: ${marker}`)
      expect(line).toContain('x'.repeat(20))
    }
  })

  it('keeps unique readable excerpts for every summarized event under the default budget and stays deterministic', () => {
    const events = Array.from({ length: 65 }, (_, index) => {
      const seq = index + 1
      return event(seq, {
        eventId: `message-${seq}`,
        payload: {
          text: `报告${String(seq).padStart(2, '0')} ${'内容'.repeat(220)} 结尾${seq}`
        }
      })
    })
    const result = hydrate(events)
    expect(result.contextText.length).toBeLessThanOrEqual(TEAM_CONTEXT_DEFAULT_BUDGET)
    expect(result.summaryThroughSeq).toBeGreaterThanOrEqual(1)
    expect(result.summaryThroughSeq).toBeLessThan(65)
    expect(result.rawCount).toBe(65 - result.summaryThroughSeq)

    const digest = digestSection(result.contextText)
    const digestLines = digest.split('\n')
    expect(digestLines).toHaveLength(result.summaryThroughSeq)
    for (let seq = 1; seq <= result.summaryThroughSeq; seq++) {
      const marker = `报告${String(seq).padStart(2, '0')}`
      const line = digestLines[seq - 1]!
      expect(line.startsWith(`[${seq}]`)).toBe(true)
      expect(line).toContain('message.posted')
      expect(line).toContain('owner')
      expect(line).toContain(marker)
      expect(line.endsWith('…')).toBe(true)
    }
    expect(digest).not.toContain('报告65')
    expect(digest).not.toContain('[digest omitted')

    const tail = rawTailSection(result.contextText)
    for (let seq = result.summaryThroughSeq + 1; seq <= 65; seq++) {
      expect(tail).toContain(
        `[${seq}] message.posted · owner :: ${JSON.stringify(events[seq - 1]!.payload)}`
      )
    }
    const persisted = result.summary?.summary ?? ''
    const persistedLines = persisted.split('\n').filter((line) => line.startsWith('['))
    expect(persistedLines).toHaveLength(result.summaryThroughSeq)
    for (let seq = 1; seq <= result.summaryThroughSeq; seq++) {
      const marker = `报告${String(seq).padStart(2, '0')}`
      const line = persistedLines[seq - 1]!
      expect(line).toContain(`[${seq}] message.posted#message-${seq} · owner :: ${marker}`)
      expect(line).toContain('内容'.repeat(5))
    }

    const again = hydrate(events)
    expect(again).toEqual(result)
    const reversed = hydrate(events.toReversed())
    expect(reversed).toEqual(result)
    expect(deterministicTeamDigest(events, 5000)).toBe(
      deterministicTeamDigest(events.toReversed(), 5000)
    )
  })

  it('extracts readable content for varied event kinds with seq, event id, kind and actor', () => {
    const events = [
      event(1, {
        eventId: 'evt-task',
        kind: 'task.created',
        actor: { kind: 'system', name: 'task-pool' },
        payload: { title: '实现摘要预算', description: '保证每条事件有内容', status: 'pending' }
      }),
      event(2, {
        eventId: 'evt-reply',
        kind: 'message.reply_completed',
        actor: { kind: 'bot', id: 'bot-a', name: '小艾' },
        payload: { reply: '已完成核心修复', outcome: 'success' }
      }),
      event(3, {
        eventId: 'evt-file',
        kind: 'file.declared',
        actor: { kind: 'system', name: 'task-pool' },
        payload: { name: 'report.md', path: '/secret/long/path/report.md' }
      }),
      event(4, {
        eventId: 'evt-decision',
        kind: 'decision.recorded',
        actor: { kind: 'bot', id: 'bot-b', name: '测试员' },
        payload: { question: '是否接受？', decision: '接受并合并' }
      }),
      event(5, {
        eventId: 'evt-review',
        kind: 'task.review_submitted',
        actor: { kind: 'system', name: 'task-pool' },
        payload: {
          title: '实现摘要预算',
          status: 'review',
          review: { summary: '验收通过', artifacts: [{ name: 'report.md' }] },
          changed: { status: { from: 'in_progress', to: 'review' } }
        }
      }),
      event(6, {
        eventId: 'evt-fallback',
        kind: 'task.updated',
        actor: { kind: 'bot', id: 'bot-c' },
        payload: { changed: ['progress'] }
      }),
      event(7, {
        eventId: 'evt-announcement',
        kind: 'announcement.published',
        actor: { kind: 'owner' },
        payload: { title: '发布通知', text: '今晚升级', version: 2 }
      })
    ]
    const digest = deterministicTeamDigest(events, 24_000)
    expect(digest).toContain(
      'Summary covers 7 visible event(s), seq 1..7; originals stay queryable by seq.'
    )
    expect(digest).toContain(
      'Inventory: announcement.published=1, decision.recorded=1, file.declared=1, message.reply_completed=1, task.created=1, task.review_submitted=1, task.updated=1'
    )
    expect(digest).toContain(
      '[1] task.created#evt-task · task-pool :: 实现摘要预算 — 保证每条事件有内容'
    )
    expect(digest).toContain('[2] message.reply_completed#evt-reply · 小艾 :: 已完成核心修复')
    expect(digest).toContain(
      '[3] file.declared#evt-file · task-pool :: report.md — /secret/long/path/report.md'
    )
    expect(digest).toContain(
      '[4] decision.recorded#evt-decision · 测试员 :: 接受并合并 — 是否接受？'
    )
    expect(digest).toContain(
      '[5] task.review_submitted#evt-review · task-pool :: 实现摘要预算 — 验收通过 — artifacts: report.md — changed: status'
    )
    expect(digest).toContain('[6] task.updated#evt-fallback · bot-c :: changed: progress')
    expect(digest).toContain(
      '[7] announcement.published#evt-announcement · owner :: 发布通知 — 今晚升级'
    )
  })

  it('bounds huge actor names, event ids and payloads while remaining within the digest budget', () => {
    const events = [
      event(1, {
        eventId: 'e'.repeat(500),
        actor: { kind: 'bot', name: 'N'.repeat(500) },
        payload: { text: 'T'.repeat(5000) }
      })
    ]
    const digest = deterministicTeamDigest(events, 1200)
    expect(digest.length).toBeLessThanOrEqual(1200)
    expect(digest).toContain(`${'N'.repeat(40)}…`)
    expect(digest).not.toContain('N'.repeat(60))
    expect(digest).toContain(`${'e'.repeat(50)}…`)
    expect(digest).not.toContain('e'.repeat(100))
    expect(digest).toContain(`${'T'.repeat(TEAM_DIGEST_PREVIEW_MAX_CHARS)}…`)
    expect(digest).not.toContain('T'.repeat(TEAM_DIGEST_PREVIEW_MAX_CHARS + 1))
    expect(deterministicTeamDigest(events, 0)).toBe('')
  })

  it('never exceeds the configured budget even when the budget cannot expand every event', () => {
    const events = Array.from({ length: 65 }, (_, index) =>
      event(index + 1, {
        payload: { text: `m${String(index + 1).padStart(2, '0')} ${'x'.repeat(30)}` }
      })
    )
    for (const budget of [256, 400, 800, 1600, 2400]) {
      const first = hydrate(events, budget)
      const second = hydrate(events, budget)
      expect(first.contextText.length).toBeLessThanOrEqual(budget)
      expect(first).toEqual(second)
      if (first.summaryThroughSeq < 65) {
        expect(first.rawCount).toBe(65 - first.summaryThroughSeq)
        expect(digestSection(first.contextText).length).toBeGreaterThan(0)
      }
    }
  })

  it('keeps all raw events when the complete unread range fits', () => {
    const events = Array.from({ length: 65 }, (_, index) => event(index + 1))
    const result = hydrate(events)
    expect(result.summary).toBeUndefined()
    expect(result.summaryThroughSeq).toBe(0)
    expect(result.rawCount).toBe(65)
    for (let seq = 1; seq <= 65; seq++) {
      expect(result.contextText).toContain(`[${seq}] message.posted`)
    }
    expect(result.contextText.length).toBeLessThanOrEqual(TEAM_CONTEXT_DEFAULT_BUDGET)
  })
})
