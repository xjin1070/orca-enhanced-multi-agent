import { describe, expect, it } from 'vitest'
import type { NativeChatBlock } from '../../../../shared/native-chat/native-chat-types'
import { summarizeBotGroupOutput } from './bot-group-output-summary'

const text = (value: string): NativeChatBlock => ({ type: 'text', text: value }) as NativeChatBlock
const image: NativeChatBlock = { type: 'image-ref', path: 'diagram.png' }
const tool = { type: 'tool-call', name: 'Bash', input: { command: 'echo ok' } } as NativeChatBlock

describe('summarizeBotGroupOutput', () => {
  it('previews only assistant prose, counts visual/tool content and ignores reasoning', () => {
    const summary = summarizeBotGroupOutput([
      { role: 'reasoning', blocks: [text('private reasoning must not leak into the preview')] },
      {
        role: 'assistant',
        blocks: [
          text('## 当前进度\n- 已完成，详见 [报告](file:///tmp/report.pdf) ![图](diagram.png)'),
          image,
          tool
        ]
      }
    ])
    expect(summary.images).toBe(1)
    expect(summary.tools).toBe(1)
    expect(summary.preview).toContain('当前进度')
    expect(summary.preview).toContain('报告')
    expect(summary.preview).not.toContain('private reasoning')
    expect(summary.preview).not.toContain('![')
    expect(summary.chars).toBeGreaterThan(10)
  })

  it('uses the saved reply as a fallback and truncates a long preview', () => {
    const summary = summarizeBotGroupOutput([], 'x'.repeat(250), 80)
    expect(summary.preview).toHaveLength(80)
    expect(summary.preview.endsWith('…')).toBe(true)
    expect(summary.chars).toBe(250)
  })

  it('labels image-only and tool-only outputs without inventing prose', () => {
    expect(summarizeBotGroupOutput([{ role: 'assistant', blocks: [image] }])).toMatchObject({
      preview: '（图片输出）',
      images: 1,
      chars: 0
    })
    expect(summarizeBotGroupOutput([{ role: 'assistant', blocks: [tool] }])).toMatchObject({
      preview: '（工具执行输出）',
      tools: 1,
      chars: 0
    })
  })
})
