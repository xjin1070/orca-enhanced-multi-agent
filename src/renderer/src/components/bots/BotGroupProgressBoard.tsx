import { Bot, Check, LoaderCircle } from 'lucide-react'
import { useMemo } from 'react'
import { cn } from '@/lib/class-names'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot as BotRecord } from '../../../../shared/bot-types'
import type { MemberRead } from './use-bot-group-items'
import {
  botGroupProgressTotals,
  summarizeBotGroupProgress,
  type BotProgressCard,
  type BotProgressStatus
} from './bot-group-progress'

const STATUS_META: Record<BotProgressStatus, { label: string; dot: string; badge: string }> = {
  working: {
    label: '工作中',
    dot: 'bg-amber-500',
    badge: 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
  },
  'needs-you': {
    label: '需要你',
    dot: 'bg-rose-500',
    badge: 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
  },
  waiting: {
    label: '等待中',
    dot: 'bg-sky-500',
    badge: 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
  },
  idle: { label: '空闲', dot: 'bg-muted-foreground/50', badge: 'bg-muted text-muted-foreground' },
  offline: {
    label: '离线',
    dot: 'bg-muted-foreground/40',
    badge: 'bg-muted text-muted-foreground'
  },
  loading: {
    label: '读取中',
    dot: 'bg-muted-foreground/40',
    badge: 'bg-muted text-muted-foreground'
  }
}

function taskLabel(card: BotProgressCard): string {
  const task = card.currentTask
  return task
    ? `当前任务 #${task.number}：${task.title}`
    : card.status === 'working'
      ? '暂无任务项，正在处理实时会话'
      : '暂无任务项'
}

function ProgressCard({ card }: { card: BotProgressCard }): React.JSX.Element {
  const meta = STATUS_META[card.status]
  return (
    <li
      data-bot-progress={card.status}
      data-bot-progress-key={card.key}
      className="rounded-md border border-border/60 bg-background/60 px-2 py-1.5"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {card.status === 'working' ? (
          <LoaderCircle aria-hidden className="size-3 shrink-0 animate-spin text-amber-500" />
        ) : (
          <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', meta.dot)} />
        )}
        <span
          className="min-w-0 flex-1 truncate text-xs font-medium text-foreground"
          title={card.name}
        >
          {card.name}
        </span>
        <span
          className={cn(
            'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium leading-4',
            meta.badge
          )}
        >
          {meta.label}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 pl-3 text-[11px] leading-4 text-muted-foreground">
        <span>进行中 {card.inProgress}</span>
        <span>已完成 {card.completed}</span>
        <span>未完成 {card.unfinished}</span>
        {card.waiting > 0 ? <span>等待 {card.waiting}</span> : null}
        {card.workingSessions > 0 ? (
          <span className="text-amber-700 dark:text-amber-300">
            活动会话 {card.workingSessions}
          </span>
        ) : null}
      </div>
      <div className="mt-1 flex min-w-0 items-start gap-1 pl-3 text-[11px] leading-4">
        {card.currentTask ? (
          <>
            <span className="shrink-0 text-muted-foreground">当前任务</span>
            <span className="min-w-0 break-words text-foreground" title={taskLabel(card)}>
              #{card.currentTask.number} {card.currentTask.title}
            </span>
          </>
        ) : (
          <span className="text-muted-foreground">{taskLabel(card)}</span>
        )}
      </div>
      {card.completedTask ? (
        <div className="mt-0.5 flex min-w-0 items-start gap-1 pl-3 text-[11px] leading-4 text-muted-foreground">
          <Check aria-hidden className="mt-0.5 size-3 shrink-0 text-emerald-500" />
          <span className="shrink-0">最近完成</span>
          <span
            className="min-w-0 break-words"
            title={`最近完成 #${card.completedTask.number}：${card.completedTask.title}`}
          >
            #{card.completedTask.number} {card.completedTask.title}
          </span>
        </div>
      ) : null}
    </li>
  )
}

/** Right-sidebar PoC: one live card per Bot with current work, completed and unfinished task counts. */
export function BotGroupProgressBoard({
  members,
  reads
}: {
  members: readonly BotRecord[]
  reads: readonly MemberRead[]
}): React.JSX.Element | null {
  const cards = useMemo(
    () =>
      summarizeBotGroupProgress(
        members.map((bot) => {
          const read = reads.find((candidate) => botRefKey(candidate.bot) === botRefKey(bot))
          return {
            key: `${bot.hostId}:${bot.id}`,
            name: bot.name,
            working: read?.working ?? 0,
            needsYou: read?.needsYou ?? 0,
            offline: read?.offline ?? false,
            state: read ? read.state : 'loading',
            chatReady: read?.chatReady,
            items: read?.list.items ?? [],
            counts: read?.list.read?.counts
          }
        })
      ),
    [members, reads]
  )
  if (cards.length === 0) return null
  const totals = botGroupProgressTotals(cards)
  return (
    <section
      aria-label="Bot 实时进度"
      data-bot-group-progress-board=""
      className="rounded-lg border border-border/70 bg-muted/30 p-2.5"
    >
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
        <Bot aria-hidden className="size-3.5 text-muted-foreground" />
        <h3 className="text-xs font-semibold text-foreground">Bot 进度</h3>
        <span className="text-[11px] text-muted-foreground">
          {totals.working > 0 ? `${totals.working} 个工作中` : '暂无进行中'}
        </span>
        {totals.needsYou > 0 ? (
          <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-300">
            {totals.needsYou} 个需要你
          </span>
        ) : null}
      </div>
      <div className="mt-0.5 pl-[22px] text-[11px] text-muted-foreground">
        任务合计 · 已完成 {totals.completed} · 未完成 {totals.unfinished}
      </div>
      <ul className="mt-2 space-y-1.5">
        {cards.map((card) => (
          <ProgressCard key={card.key} card={card} />
        ))}
      </ul>
    </section>
  )
}
