import { describe, expect, it } from 'vitest'
import type { NativeChatBlock } from '../../../../shared/native-chat/native-chat-types'
import { extractBotOutputFiles, resolveBotOutputFilesWithToolPaths } from './bot-output-files'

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
  it('resolves relative prose names to absolute paths actually present in tool activity and drops hypothetical names', () => {
    const messages = [
      {
        role: 'assistant',
        blocks: [
          {
            type: 'tool-call',
            name: 'Bash',
            input: { command: 'cd "D:\\work\\交付" && dotnet build -o D:\\work\\交付\\dist' }
          } as NativeChatBlock,
          {
            type: 'tool-result',
            output:
              'Built D:\\work\\交付\\dist\\T10GastricPlatform_1.4.0_x64-setup.exe and D:\\work\\交付\\Android\\t10-platform-1.4.0.apk',
            isError: false
          } as NativeChatBlock,
          text(
            '交付 `T10GastricPlatform_1.4.0_x64-setup.exe`、`t10-platform-1.4.0.apk`、`not-exist.exe`、`E:\\archive\\report.pdf`'
          )
        ]
      }
    ]
    const candidates = extractBotOutputFiles(messages)
    const files = resolveBotOutputFilesWithToolPaths(candidates, messages)
    expect(files).toEqual([
      {
        path: 'D:\\work\\交付\\dist\\T10GastricPlatform_1.4.0_x64-setup.exe',
        name: 'T10GastricPlatform_1.4.0_x64-setup.exe'
      },
      { path: 'D:\\work\\交付\\Android\\t10-platform-1.4.0.apk', name: 't10-platform-1.4.0.apk' },
      { path: 'E:\\archive\\report.pdf', name: 'report.pdf' }
    ])
  })
  it('deduplicates different relative spellings that resolve to the same real tool path and ignores private reasoning', () => {
    const messages = [
      { role: 'reasoning', blocks: [text('secret D:\\private\\never.exe')] },
      {
        role: 'assistant',
        blocks: [
          {
            type: 'tool-call',
            name: 'Bash',
            input: { command: 'dir D:\\deliver\\releases.json' }
          } as NativeChatBlock,
          text('见 `releases.json` 和 `./releases.json`，不要 `never.exe`')
        ]
      }
    ]
    const files = resolveBotOutputFilesWithToolPaths(extractBotOutputFiles(messages), messages)
    expect(files).toEqual([{ path: 'D:\\deliver\\releases.json', name: 'releases.json' }])
  })
  it('never mistakes https URLs or web download routes for local files', () => {
    const messages = [
      {
        role: 'assistant',
        blocks: [
          {
            type: 'tool-result',
            output:
              'GET https://t10-gastric.cloud/downloads/t10-platform-1.4.0.apk -> 200; GET http://127.0.0.1:18080/downloads/not-exist.exe -> 404',
            isError: false
          } as NativeChatBlock,
          text('下载 `t10-platform-1.4.0.apk` 和 `not-exist.exe`')
        ]
      }
    ]
    expect(resolveBotOutputFilesWithToolPaths(extractBotOutputFiles(messages), messages)).toEqual(
      []
    )
  })
})
