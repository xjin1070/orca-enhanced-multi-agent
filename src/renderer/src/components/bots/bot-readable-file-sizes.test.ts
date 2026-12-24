import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat/native-chat-types'
import {
  formatFileSize,
  humanizeBotFileSizeMessages,
  humanizeByteSizes
} from './bot-readable-file-sizes'

describe('formatFileSize', () => {
  it('uses readable binary units with at most two decimals', () => {
    expect(formatFileSize(0)).toBe('0 B')
    expect(formatFileSize(949)).toBe('949 B')
    expect(formatFileSize(1024)).toBe('1 KB')
    expect(formatFileSize(1536)).toBe('1.5 KB')
    expect(formatFileSize(1024 ** 2)).toBe('1 MB')
    expect(formatFileSize(1024 ** 3)).toBe('1 GB')
    expect(formatFileSize(5 * 1024 ** 4)).toBe('5 TB')
  })
})

describe('humanizeByteSizes', () => {
  it('turns raw byte counts in the screenshot file table into readable KB/MB values', () => {
    const markdown = [
      '| 文件 | 大小 |',
      '| --- | ---: |',
      '| `T10_桌面端演示_1080p.mp4` | 56,811,182 B |',
      '| `T10_桌面端演示_1080p_无声轨.mp4` | 51,611,800 B |',
      '| `T10_桌面端演示_720p_网络版.mp4` | 19,243,925 B |',
      '| `T10_桌面端演示.srt` | 5,949 B |',
      '| `录制核验.json` | 23,729 B |',
      '| `tiny.txt` | 949 B |',
      '| `already.txt` | 1.5 MB |'
    ].join('\n')
    expect(humanizeByteSizes(markdown)).toBe(
      [
        '| 文件 | 大小 |',
        '| --- | ---: |',
        '| `T10_桌面端演示_1080p.mp4` | 54.18 MB |',
        '| `T10_桌面端演示_1080p_无声轨.mp4` | 49.22 MB |',
        '| `T10_桌面端演示_720p_网络版.mp4` | 18.35 MB |',
        '| `T10_桌面端演示.srt` | 5.81 KB |',
        '| `录制核验.json` | 23.17 KB |',
        '| `tiny.txt` | 949 B |',
        '| `already.txt` | 1.5 MB |'
      ].join('\n')
    )
  })

  it('also converts bullets and prose but leaves non-byte units and fenced examples alone', () => {
    const text = [
      '- `T10_桌面端演示_1080p_无声轨.mp4`：51,611,800 B',
      '合计 127,696,585 B（约 121.8 MiB）',
      '总大小 56,811,182 B 不算表格',
      '| f.bin | 1,048,576 bytes |',
      'network speed 12 b stays bits',
      '',
      '```',
      '| code | 56,811,182 B |',
      '```'
    ].join('\n')
    const output = humanizeByteSizes(text)
    expect(output).toContain('- `T10_桌面端演示_1080p_无声轨.mp4`：49.22 MB')
    expect(output).toContain('合计 121.78 MB（约 121.8 MiB）')
    expect(output).toContain('总大小 54.18 MB 不算表格')
    expect(output).toContain('| f.bin | 1 MB |')
    expect(output).toContain('network speed 12 b stays bits')
    expect(output).toContain('| code | 56,811,182 B |')
  })
})

describe('humanizeBotFileSizeMessages', () => {
  const table = '| 文件 | 大小 |\n| --- | ---: |\n| demo.mp4 | 56,811,182 B |'
  const msg = (role: string, blocks: unknown[]): NativeChatMessage =>
    ({ id: role, role, blocks }) as unknown as NativeChatMessage

  it('clones only changed assistant prose and never mutates the original stored message', () => {
    const assistant = msg('assistant', [{ type: 'text', text: table }])
    const reasoning = msg('reasoning', [{ type: 'text', text: table }])
    const user = msg('user', [{ type: 'text', text: table }])
    const result = humanizeBotFileSizeMessages([assistant, reasoning, user])
    expect((result[0]?.blocks[0] as { text: string }).text).toContain('54.18 MB')
    expect(result[0]).not.toBe(assistant)
    expect((assistant.blocks[0] as { text: string }).text).toContain('56,811,182 B')
    expect(result[1]).toBe(reasoning)
    expect(result[2]).toBe(user)
  })

  it('returns the original array when no assistant table needs formatting', () => {
    const messages = [msg('assistant', [{ type: 'text', text: '没有文件大小表格' }])]
    expect(humanizeBotFileSizeMessages(messages)).toBe(messages)
  })
})
