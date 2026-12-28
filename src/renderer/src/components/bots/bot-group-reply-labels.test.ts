import { describe, expect, it } from 'vitest'
import zh from '../../i18n/locales/zh.json'
import { formatBotGroupAudience } from '../../../../shared/bots/groups/bot-group-mentions'

type Translate = Parameters<typeof formatBotGroupAudience>[3]
const groups = zh.bots.groups as unknown as Record<string, unknown>
const t = ((key: string, fallback: string, params?: Record<string, unknown>) => {
  const translated = groups[key.replace('bots.groups.', '')]
  let value = typeof translated === 'string' ? translated : fallback
  for (const [name, replacement] of Object.entries(params ?? {})) {
    value = value.replaceAll(`{{${name}}}`, String(replacement))
  }
  return value
}) as Translate

const group = {
  replyMode: { kind: 'all' },
  members: [
    { botId: 'ds', sessionId: 's-ds' },
    { botId: 'codex', sessionId: 's-codex' },
    { botId: 'claudebot', sessionId: 's-claude' }
  ]
} as unknown as Parameters<typeof formatBotGroupAudience>[1]
const bots = [
  { id: 'ds', name: 'DS' },
  { id: 'codex', name: 'Codex' },
  { id: 'claudebot', name: 'Claudebot' }
]

describe('Bot group reply-mode labels', () => {
  it('uses member wording for all and mentioned-only replies without changing member names', () => {
    expect(formatBotGroupAudience({ addressed: false, ids: [] } as never, group, bots, t)).toBe(
      '所有成员'
    )
    expect(formatBotGroupAudience({ addressed: true, ids: [] } as never, group, bots, t)).toBe(
      '仅在被 @ 的成员'
    )
    expect(formatBotGroupAudience({ addressed: true, ids: ['ds'] } as never, group, bots, t)).toBe(
      'DS'
    )
    expect(
      formatBotGroupAudience(
        { addressed: true, ids: ['ds', 'codex', 'claudebot'] } as never,
        group,
        bots,
        t
      )
    ).toBe('所有成员 · 3')
    expect(
      formatBotGroupAudience({ addressed: true, ids: ['ds', 'codex'] } as never, group, bots, t)
    ).toBe('2 位被 @ 的成员')
  })
})
