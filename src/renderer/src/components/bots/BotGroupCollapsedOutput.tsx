import { ChevronDown } from 'lucide-react'
import type { BotGroupOutputSummary } from './bot-group-output-summary'

/** Compact replacement for a folded Bot turn; clicking anywhere on the card expands it. */
export function BotGroupCollapsedOutput({
  botName,
  summary,
  onExpand
}: {
  botName: string
  summary: BotGroupOutputSummary
  onExpand: () => void
}): React.JSX.Element {
  const stats = [
    summary.chars > 0 ? `${summary.chars} 字` : null,
    summary.images > 0 ? `${summary.images} 张图片` : null,
    summary.tools > 0 ? `${summary.tools} 次工具调用` : null,
    summary.files ? `${summary.files} 个文件` : null
  ].filter(Boolean)
  return (
    <button
      type="button"
      data-bot-group-output-collapsed=""
      aria-label={`展开 ${botName} 的完整输出`}
      title="展开完整输出"
      onClick={onExpand}
      className="flex w-full min-w-0 items-start gap-2 rounded-lg border border-dashed border-border/80 bg-muted/30 px-3 py-2 text-left transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <ChevronDown aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <span className="font-medium text-foreground">已收起 {botName} 的输出</span>
          {stats.length > 0 ? (
            <span className="text-[11px] text-muted-foreground">{stats.join(' · ')}</span>
          ) : null}
        </span>
        <span className="mt-0.5 line-clamp-2 block break-words text-xs text-muted-foreground">
          {summary.preview}
        </span>
      </span>
    </button>
  )
}
