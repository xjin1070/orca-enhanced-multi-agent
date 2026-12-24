import { describe, expect, it } from 'vitest'
import type { NativeChatBlock } from '../../../../shared/native-chat/native-chat-types'
import { extractBotOutputFileHints, extractBotOutputFiles } from './bot-output-files'

const text = (value: string): NativeChatBlock => ({ type: 'text', text: value }) as NativeChatBlock

describe('extractBotOutputFiles', () => {
  it('collects delivered files from backticked paths and file links, in order, without duplicates or web URLs', () => {
    const reply = [
      '论文已发你：',
      '- PDF: `D:\\Users\\xjin1\\Desktop\\报告.pdf`',
      '- Word: `D:\\Users\\xjin1\\Desktop\\报告.docx`',
      '- 原件: `D:\\Users\\xjin1\\Documents\\设计成果\\归档.docx` / `.pdf`',
      '预览：[报告](file:///D:/work/My%20Report.pdf) 网页 https://example.com/a.pdf 不算',
      '再次提到 D:\\Users\\xjin1\\Desktop\\报告.pdf 只算一次'
    ].join('\n')
    const files = extractBotOutputFiles([{ role: 'assistant', blocks: [text(reply)] }])
    expect(files).toEqual([
      { path: 'D:\\Users\\xjin1\\Desktop\\报告.pdf', name: '报告.pdf' },
      { path: 'D:\\Users\\xjin1\\Desktop\\报告.docx', name: '报告.docx' },
      { path: 'D:\\Users\\xjin1\\Documents\\设计成果\\归档.docx', name: '归档.docx' },
      { path: 'D:\\work\\My Report.pdf', name: 'My Report.pdf' }
    ])
  })

  it('handles spaces, Unix absolute paths, inline relative paths and the saved reply fallback', () => {
    const reply = [
      '交付 C:\\Program Files\\out.pptx 和 /tmp/out/chart.png',
      '相对路径 `设计成果/a.docx`，单独扩展名 `.pdf` 不算',
      '重复 https://example.com/share/report.pdf 不算'
    ].join('\n')
    const files = extractBotOutputFiles([], reply)
    expect(files).toEqual([
      { path: 'C:\\Program Files\\out.pptx', name: 'out.pptx' },
      { path: '/tmp/out/chart.png', name: 'chart.png' },
      { path: '设计成果/a.docx', name: 'a.docx' }
    ])
  })

  it('reads assistant prose only, never private reasoning or tool payloads', () => {
    const files = extractBotOutputFiles([
      { role: 'reasoning', blocks: [text('maybe save to D:\\secret\\plan.pdf')] },
      { role: 'tool', blocks: [text('D:\\temp\\tool-output.zip')] },
      {
        role: 'assistant',
        blocks: [
          {
            type: 'tool-call',
            name: 'Write',
            input: { file_path: 'D:\\src\\internal.ts' }
          } as NativeChatBlock,
          text('成品见 `D:\\交付\\论文.pdf`')
        ]
      }
    ])
    expect(files.map((file) => file.name)).toEqual(['论文.pdf'])
  })

  it('collects path-bearing tool inputs/results and user hints for cwd resolution, never reasoning', () => {
    const hints = extractBotOutputFileHints([
      { role: 'reasoning', blocks: [text('private D:\\secret\\plan.pdf')] },
      {
        role: 'assistant',
        blocks: [
          {
            type: 'tool-call',
            name: 'Bash',
            input: { command: 'cd "D:\\work\\交付" && npm run build' }
          } as NativeChatBlock,
          {
            type: 'tool-result',
            output: 'artifact written to D:\\work\\交付\\dist\\app.exe',
            isError: false
          } as NativeChatBlock,
          text('成品 app.exe')
        ]
      },
      { role: 'user', blocks: [text('项目在 E:\\Projects\\Demo')] }
    ])
    expect(hints).toContain('cd "D:\\work\\交付" && npm run build')
    expect(hints).toContain('artifact written to D:\\work\\交付\\dist\\app.exe')
    expect(hints).toContain('项目在 E:\\Projects\\Demo')
    expect(hints.join('\n')).not.toContain('secret')
  })
})
