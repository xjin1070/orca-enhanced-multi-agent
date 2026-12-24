import { describe, expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { redactBotGroupTraceDetail, summarizeBotGroupTrace } from './bot-group-trace-summary'

function item(itemId: string, body: Record<string, unknown>, sequence = 1): AgentJournalRenderItem {
  return {
    itemId,
    revision: 1,
    sequence,
    observedAt: sequence,
    body
  } as unknown as AgentJournalRenderItem
}

describe('summarizeBotGroupTrace', () => {
  it('keeps observable reasoning summaries, tool states and diffs without inventing hidden thoughts', () => {
    const summary = summarizeBotGroupTrace([
      item('reason', {
        kind: 'message',
        role: 'reasoning',
        blocks: [{ type: 'text', text: 'Inspect the report,\n then rebuild the merged PDF.' }]
      }),
      item('tool-a', {
        kind: 'tool-call',
        name: 'Bash',
        input: {
          command: 'curl -H "Authorization: Bearer dummy-token-123456" https://example.test'
        },
        state: 'completed'
      }),
      item('tool-b', {
        kind: 'tool-call',
        name: 'Read',
        input: { file_path: 'D:/work/report.docx' },
        state: 'running'
      }),
      item('change', {
        kind: 'diff',
        path: '2 files',
        patch: { head: '', byteLength: 0, digest: '', truncated: false }
      })
    ])
    expect(summary).toMatchObject({
      total: 4,
      hidden: 0,
      reasoning: 1,
      tools: 2,
      running: 1,
      failed: 0,
      diffs: 1
    })
    expect(summary.shown.map((entry) => entry.kind)).toEqual(['reasoning', 'tool', 'tool', 'diff'])
    expect(summary.shown[0]?.detail).toContain('rebuild the merged PDF')
    expect(summary.shown[1]?.detail).not.toContain('dummy-token-123456')
    expect(summary.shown[1]?.detail).toContain('[REDACTED]')
    expect(summary.shown[2]).toMatchObject({
      title: 'Read',
      state: 'running',
      detail: 'D:/work/report.docx'
    })
  })

  it('caps compact cards at the newest entries and reports what was folded', () => {
    const items = Array.from({ length: 5 }, (_, index) =>
      item(`tool-${index}`, {
        kind: 'tool-call',
        name: 'Bash',
        input: { command: `step ${index}` },
        state: index === 3 ? 'failed' : 'completed'
      })
    )
    const summary = summarizeBotGroupTrace(items, 2)
    expect(summary.total).toBe(5)
    expect(summary.hidden).toBe(3)
    expect(summary.shown.map((entry) => entry.detail)).toEqual(['step 3', 'step 4'])
    expect(summary).toMatchObject({ tools: 5, failed: 1, running: 0, reasoning: 0 })
  })

  it('does not claim a reasoning summary when the provider only recorded tools', () => {
    const summary = summarizeBotGroupTrace([
      item('tool', {
        kind: 'tool-call',
        name: 'Bash',
        input: { command: 'echo ok' },
        state: 'completed'
      })
    ])
    expect(summary.reasoning).toBe(0)
    expect(summary.tools).toBe(1)
    expect(summary.shown).toHaveLength(1)
  })

  it('redacts common credential shapes in compact details', () => {
    expect(redactBotGroupTraceDetail('api_key=super-secret-value')).not.toContain(
      'dummy-secret-789'
    )
    expect(redactBotGroupTraceDetail('dummyword ' + 'sk-' + 'c287cd7e9034811f')).toContain(
      '[REDACTED]'
    )
  })
})
