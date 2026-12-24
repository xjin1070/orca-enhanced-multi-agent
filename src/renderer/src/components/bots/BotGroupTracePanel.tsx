import { Check, CircleX, FilePenLine, LoaderCircle, Sparkles, Wrench } from 'lucide-react'
import { useMemo } from 'react'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { summarizeBotGroupTrace, type BotGroupTraceEntry } from './bot-group-trace-summary'
import { useBotGroupTraceMode } from './bot-group-trace-mode'
import { compactionSizeText, type BotGroupCompactionEvent } from './bot-group-compaction'
import { cn } from '@/lib/class-names'

function EntryIcon({ entry }: { entry: BotGroupTraceEntry }): React.JSX.Element {
  if (entry.kind === 'reasoning')
    return <Sparkles className="mt-0.5 size-3 shrink-0 text-violet-500" />
  if (entry.kind === 'diff') return <FilePenLine className="mt-0.5 size-3 shrink-0 text-sky-500" />
  if (entry.state === 'running')
    return <LoaderCircle className="mt-0.5 size-3 shrink-0 animate-spin text-amber-500" />
  if (entry.state === 'failed') return <CircleX className="mt-0.5 size-3 shrink-0 text-red-500" />
  return entry.state === 'completed' ? (
    <Check className="mt-0.5 size-3 shrink-0 text-emerald-500" />
  ) : (
    <Wrench className="mt-0.5 size-3 shrink-0 text-chat-foreground-faint" />
  )
}

/** Compact observable-process card for one Bot member turn; trace details follow Off mode, compaction notices stay visible. */
export function BotGroupTracePanel({
  items,
  compactions = []
}: {
  items: readonly AgentJournalRenderItem[]
  /** Provider-emitted context compaction notices only; never inferred from elapsed time or usage. */
  compactions?: readonly BotGroupCompactionEvent[]
}): React.JSX.Element | null {
  const mode = useBotGroupTraceMode()
  const summary = useMemo(() => summarizeBotGroupTrace(items), [items])
  if (
    (mode === 'off' && compactions.length === 0) ||
    (summary.total === 0 && compactions.length === 0)
  )
    return null
  const counts = [
    summary.tools > 0 ? `工具 ${summary.tools}` : null,
    summary.reasoning > 0 ? `思考摘要 ${summary.reasoning}` : null,
    summary.diffs > 0 ? `改动 ${summary.diffs}` : null,
    summary.running > 0 ? `${summary.running} 进行中` : null,
    summary.failed > 0 ? `${summary.failed} 失败` : null,
    compactions.length > 0 ? `上下文压缩 ${compactions.length}` : null
  ].filter(Boolean)
  return (
    <div
      data-bot-group-trace={mode}
      className="rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
    >
      {mode !== 'off' ? (
        <>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-chat-foreground-faint">
            <span className="font-medium text-chat-foreground">执行过程</span>
            <span>{counts.join(' · ')}</span>
            {mode === 'detailed' ? <span>· 下方已展开完整轨迹</span> : null}
          </div>
          <ol className="mt-1.5 space-y-1">
            {summary.hidden > 0 ? (
              <li className="pl-5 text-chat-foreground-faint">更早的 {summary.hidden} 步已折叠</li>
            ) : null}
            {summary.shown.map((entry) => (
              <li key={entry.key} className="flex min-w-0 items-start gap-1.5">
                <EntryIcon entry={entry} />
                <span className="shrink-0 font-mono text-[11px] text-chat-foreground">
                  {entry.kind === 'reasoning' ? '思考' : entry.title}
                </span>
                {entry.detail ? (
                  <span
                    className={cn('min-w-0 break-words', entry.kind === 'reasoning' && 'italic')}
                  >
                    {entry.detail}
                  </span>
                ) : null}
              </li>
            ))}
          </ol>
          {summary.reasoning === 0 ? (
            <p className="mt-1.5 text-[11px] text-chat-foreground-faint">
              该模型没有提供可见的思考摘要，以上是可观察的工具与改动轨迹。
            </p>
          ) : null}
        </>
      ) : null}
      {compactions.length > 0 ? (
        <div
          className={cn('space-y-1.5', mode !== 'off' && 'mt-1.5 border-t border-border/60 pt-1.5')}
        >
          {compactions.map((event) => {
            const sizes = compactionSizeText(event)
            return (
              <div
                key={event.key}
                role="status"
                data-bot-group-compaction-notice=""
                className="flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[11px] leading-4 text-amber-800 dark:text-amber-200"
              >
                <span aria-hidden className="mt-px shrink-0 font-semibold">
                  ↻
                </span>
                <div className="min-w-0">
                  <div className="font-medium">
                    {event.idle ? '空闲时已压缩上下文' : '上下文已压缩'}
                    {sizes ? ` · ${sizes}` : ''}
                    {!sizes ? ' · 底层未报告压缩前后大小' : ''}
                  </div>
                  <div className="text-amber-700/90 dark:text-amber-300/90">
                    压缩发生在已显示的 {event.afterObservableSteps}{' '}
                    个可观察步骤之后；从下一步起使用压缩后的上下文，此前的上下文由底层摘要保留。
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
