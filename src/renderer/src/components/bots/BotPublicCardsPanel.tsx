import { useState } from 'react'
import { ChevronDown, Contact, Pencil, Save, X } from 'lucide-react'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/groups/bot-group'
import type { BotPublicCard } from '../../../../shared/bots/bot-group-collaboration'
import { collaborationActions, useBotGroupCollaboration } from './bot-group-collaboration-store'

type Draft = {
  botId: string
  specialties: string
  responsibilities: string
  avoid: string
  skills: string
  workDirectories: string
}
const emptyDraft = (botId: string, card?: BotPublicCard): Draft => ({
  botId,
  specialties: card?.specialties ?? '',
  responsibilities: card?.responsibilities ?? '',
  avoid: card?.avoid ?? '',
  skills: card?.skills.join('\n') ?? '',
  workDirectories: card?.workDirectories.join('\n') ?? ''
})
const splitLines = (value: string) =>
  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)

export function BotPublicCardsPanel({
  group,
  members
}: {
  group: BotGroup
  members: readonly Bot[]
}): React.JSX.Element {
  const { snapshot } = useBotGroupCollaboration(group)
  const [expanded, setExpanded] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const cards = snapshot.cards ?? []
  const save = async () => {
    if (!draft) return
    setSaving(true)
    const card = await collaborationActions.savePublicCard(group, {
      botId: draft.botId,
      specialties: draft.specialties,
      responsibilities: draft.responsibilities,
      avoid: draft.avoid,
      skills: splitLines(draft.skills),
      workDirectories: splitLines(draft.workDirectories)
    })
    setSaving(false)
    if (card) setDraft(null)
  }
  return (
    <section
      data-bot-public-cards=""
      className="mb-2 rounded-lg border border-border/70 bg-muted/20 text-xs"
    >
      <div className="flex items-center gap-1.5 px-2.5 py-2">
        <Contact className="size-3.5 shrink-0 text-sky-500" />
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="min-w-0 flex-1 text-left"
        >
          <span className="font-semibold text-foreground">公开协作卡</span>
          <span className="ml-1.5 text-[10px] text-muted-foreground">
            {cards.length} 张 · 仅公开职责，不读取 SOUL.md
          </span>
        </button>
        <button
          type="button"
          aria-label={expanded ? '收起公开协作卡' : '展开公开协作卡'}
          onClick={() => setExpanded(!expanded)}
          className="rounded p-1 text-muted-foreground hover:bg-foreground/10"
        >
          <ChevronDown className={`size-3 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {expanded ? (
        <div className="space-y-2 border-t border-border/60 p-2.5">
          {members
            .map((member) => {
              const card = cards.find((value) => value.botId === member.id)
              if (draft?.botId === member.id)
                return (
                  <div
                    key={member.id}
                    data-card-editor={member.id}
                    className="space-y-1.5 rounded-md border border-sky-500/30 bg-background/70 p-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-medium">编辑 {member.name} 的公开协作卡</span>
                      <button
                        type="button"
                        aria-label="取消编辑协作卡"
                        onClick={() => setDraft(null)}
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                    <label className="block text-[10px] text-muted-foreground">
                      擅长的任务类型
                      <input
                        aria-label="擅长任务"
                        value={draft.specialties}
                        onChange={(event) =>
                          setDraft({ ...draft, specialties: event.target.value })
                        }
                        className="mt-0.5 w-full rounded border border-border bg-background px-1.5 py-1 text-[11px] text-foreground outline-none"
                        placeholder="例：轻量代码、脚本、单元测试"
                      />
                    </label>
                    <label className="block text-[10px] text-muted-foreground">
                      当前职责
                      <textarea
                        aria-label="当前职责"
                        value={draft.responsibilities}
                        onChange={(event) =>
                          setDraft({ ...draft, responsibilities: event.target.value })
                        }
                        className="mt-0.5 min-h-12 w-full rounded border border-border bg-background px-1.5 py-1 text-[11px] text-foreground outline-none"
                      />
                    </label>
                    <label className="block text-[10px] text-muted-foreground">
                      不应分派的工作
                      <textarea
                        aria-label="避免分派"
                        value={draft.avoid}
                        onChange={(event) => setDraft({ ...draft, avoid: event.target.value })}
                        className="mt-0.5 min-h-12 w-full rounded border border-border bg-background px-1.5 py-1 text-[11px] text-foreground outline-none"
                        placeholder="例：大型改造、高风险变更"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <label className="block text-[10px] text-muted-foreground">
                        公开技能（每行一个）
                        <textarea
                          aria-label="公开技能"
                          value={draft.skills}
                          onChange={(event) => setDraft({ ...draft, skills: event.target.value })}
                          className="mt-0.5 min-h-16 w-full rounded border border-border bg-background px-1.5 py-1 text-[11px] text-foreground outline-none"
                        />
                      </label>
                      <label className="block text-[10px] text-muted-foreground">
                        可公开工作目录（每行一个）
                        <textarea
                          aria-label="公开工作目录"
                          value={draft.workDirectories}
                          onChange={(event) =>
                            setDraft({ ...draft, workDirectories: event.target.value })
                          }
                          className="mt-0.5 min-h-16 w-full rounded border border-border bg-background px-1.5 py-1 text-[11px] text-foreground outline-none"
                        />
                      </label>
                    </div>
                    <p className="text-[10px] text-muted-foreground">
                      只填写愿意让本群其他成员看到的信息。清空全部字段并保存会撤回这张卡。
                    </p>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void save()}
                      className="inline-flex items-center gap-1 rounded bg-sky-500 px-2 py-1 text-[11px] font-medium text-zinc-950 disabled:opacity-50"
                    >
                      <Save className="size-3" />
                      {saving ? '保存中…' : '保存公开卡'}
                    </button>
                  </div>
                )
              return (
                <div
                  key={member.id}
                  data-public-card={member.id}
                  className="rounded-md border border-border/60 bg-background/50 px-2 py-1.5 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-medium text-foreground">{member.name}</span>
                    <button
                      type="button"
                      aria-label={`编辑 ${member.name} 的公开协作卡`}
                      title="编辑公开协作卡"
                      onClick={() => setDraft(emptyDraft(member.id, card))}
                      className="rounded p-0.5 text-muted-foreground hover:bg-foreground/10"
                    >
                      <Pencil className="size-3" />
                    </button>
                  </div>
                  {card ? (
                    <dl className="mt-1 space-y-0.5 text-[10px] leading-4">
                      <div>
                        <dt className="inline text-muted-foreground">擅长：</dt>
                        <dd className="inline whitespace-pre-wrap break-words">
                          {card.specialties || '未填写'}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline text-muted-foreground">职责：</dt>
                        <dd className="inline whitespace-pre-wrap break-words">
                          {card.responsibilities || '未填写'}
                        </dd>
                      </div>
                      <div>
                        <dt className="inline text-muted-foreground">避免分派：</dt>
                        <dd className="inline whitespace-pre-wrap break-words">
                          {card.avoid || '未填写'}
                        </dd>
                      </div>
                      {card.skills.length > 0 ? (
                        <div>
                          <dt className="inline text-muted-foreground">技能：</dt>
                          <dd className="inline">{card.skills.join('、')}</dd>
                        </div>
                      ) : null}
                      {card.workDirectories.length > 0 ? (
                        <div>
                          <dt className="inline text-muted-foreground">工作目录：</dt>
                          <dd className="inline break-all">{card.workDirectories.join('、')}</dd>
                        </div>
                      ) : null}
                    </dl>
                  ) : (
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      未填写 · 点铅笔公开职责
                    </p>
                  )}
                </div>
              )
            })
            .filter(Boolean)}
        </div>
      ) : null}
    </section>
  )
}
