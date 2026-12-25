import { useEffect, useState } from 'react'
import { CheckCircle2, ChevronDown, ChevronUp, Crown, LocateFixed } from 'lucide-react'
import type { BotGroupLeadSummary } from './bot-group-lead-summary'
import { NativeChatMarkdown } from '../native-chat/markdown/NativeChatMarkdown'
import { NativeChatCodeBlock } from '../native-chat/markdown/code/NativeChatCodeBlock'

/** Keeps the lead Agent's final answer visible after every member settles, even when later replies bury it. */
export function BotGroupLeadSummaryDock({
  summary,
  onLocate,
  completed = false,
  onAcknowledge
}: {
  summary: BotGroupLeadSummary
  onLocate: (operationId: string) => void
  /** Fresh completion: glow near the composer until the owner interacts with a completion surface. */
  completed?: boolean
  onAcknowledge?: () => void
}): React.JSX.Element {
  const [collapsed, setCollapsed] = useState(false)
  useEffect(() => {
    setCollapsed(false)
  }, [summary.operationId])
  return (
    <section
      data-bot-lead-summary=""
      data-bot-lead-summary-turn={summary.operationId}
      data-bot-lead-completion={completed ? 'true' : undefined}
      aria-label="主 Agent 最终汇总"
      onPointerDownCapture={() => {
        if (completed) onAcknowledge?.()
      }}
      className={`mx-auto mb-1.5 w-[calc(100%-1.25rem)] max-w-[calc(var(--chat-content-max-width)-1.25rem)] overflow-hidden rounded-xl border bg-amber-500/[0.055] transition-[border-color,box-shadow] duration-300 ${
        completed
          ? 'border-amber-400/80 shadow-[0_0_0_1px_rgba(245,158,11,0.28),0_0_24px_rgba(245,158,11,0.18)] ring-2 ring-amber-400/35'
          : 'border-amber-500/35 shadow-sm'
      }`}
    >
      <div className="flex min-w-0 items-center gap-1.5 px-2.5 py-1.5">
        <Crown aria-hidden className="size-3 shrink-0 text-amber-500" />
        <span className="shrink-0 text-[11px] font-semibold text-foreground">
          主 Agent 最终汇总
        </span>
        {completed ? (
          <span
            data-bot-lead-completion-badge=""
            className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-600 dark:text-amber-300"
          >
            <CheckCircle2 aria-hidden className="size-2.5" />
            任务完成
          </span>
        ) : null}
        <span className="min-w-0 truncate text-[10px] text-muted-foreground">
          {summary.botName} · 所有 Agent 已结束运行
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="定位到主 Agent 最终汇总原文"
            title="在会话中定位这条最终回复"
            onClick={() => onLocate(summary.operationId)}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] text-muted-foreground transition-colors hover:bg-amber-500/15 hover:text-foreground"
          >
            <LocateFixed aria-hidden className="size-3" />
            查看原文
          </button>
          <button
            type="button"
            aria-label={collapsed ? '展开主 Agent 最终汇总' : '收起主 Agent 最终汇总'}
            aria-expanded={!collapsed}
            title={collapsed ? '展开最终汇总' : '收起最终汇总'}
            onClick={() => setCollapsed((value) => !value)}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-amber-500/15 hover:text-foreground"
          >
            {collapsed ? (
              <ChevronDown aria-hidden className="size-3.5" />
            ) : (
              <ChevronUp aria-hidden className="size-3.5" />
            )}
          </button>
        </div>
      </div>
      {collapsed ? null : (
        <div
          data-bot-lead-summary-body=""
          className="scrollbar-sleek max-h-52 overflow-x-hidden overflow-y-auto border-t border-amber-500/20 px-3 py-2 text-foreground/90"
        >
          <NativeChatMarkdown
            rowKey={`bot-lead-summary:${summary.operationId}`}
            content={summary.text}
            variant="document"
            className="text-xs"
            renderCodeBlock={NativeChatCodeBlock}
          />
        </div>
      )}
    </section>
  )
}
