import { Check, CircleX, FilePenLine, LoaderCircle, Sparkles, Wrench } from 'lucide-react'
import { useMemo } from 'react'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { summarizeBotGroupTrace, type BotGroupTraceEntry } from './bot-group-trace-summary'
import { useBotGroupTraceMode } from './bot-group-trace-mode'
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

/** Compact observable-process card for one Bot member turn; hidden entirely in Off mode. */
export function BotGroupTracePanel({
  items
}: {
  items: readonly AgentJournalRenderItem[]
}): React.JSX.Element | null {
  const mode = useBotGroupTraceMode()
  const summary = useMemo(() => summarizeBotGroupTrace(items), [items])
  if (mode === 'off' || summary.total === 0) return null
  const counts = [
    summary.tools > 0 ? `工具 ${summary.tools}` : null,
    summary.reasoning > 0 ? `思考摘要 ${summary.reasoning}` : null,
    summary.diffs > 0 ? `改动 ${summary.diffs}` : null,
    summary.running > 0 ? `${summary.running} 进行中` : null,
    summary.failed > 0 ? `${summary.failed} 失败` : null
  ].filter(Boolean)
  return (
    <div
      data-bot-group-trace={mode}
      className="rounded-lg border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
    >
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
              <span className={cn('min-w-0 break-words', entry.kind === 'reasoning' && 'italic')}>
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
    </div>
  )
}
