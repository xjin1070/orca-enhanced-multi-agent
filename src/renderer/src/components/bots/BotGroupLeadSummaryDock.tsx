import { useEffect, useState } from 'react'
import { CheckCircle2, ChevronDown, ChevronUp, Crown, LocateFixed } from 'lucide-react'
import type { BotGroupMessage } from '../../../../shared/bots/groups/bot-group'
import { latestBotGroupLeadSummary, type BotGroupLeadSummary } from './bot-group-lead-summary'
import {
  hasViewedBotGroupLeadSummary,
  markBotGroupLeadSummaryViewed
} from './bot-group-lead-summary-read'
import { NativeChatMarkdown } from '../native-chat/markdown/NativeChatMarkdown'
import { NativeChatCodeBlock } from '../native-chat/markdown/code/NativeChatCodeBlock'

const AGGREGATE_VIEW = 'all'

/** Latest settled reply per active lead, in pick order; leads without a reply in the newest round are omitted. */
export function collectBotGroupLeadSummaries(
  messages: readonly BotGroupMessage[],
  leadBotIds: readonly string[]
): BotGroupLeadSummary[] {
  const seen = new Set<string>()
  const summaries: BotGroupLeadSummary[] = []
  for (const leadBotId of leadBotIds) {
    if (seen.has(leadBotId)) {
      continue
    }
    seen.add(leadBotId)
    const summary = latestBotGroupLeadSummary(messages, leadBotId)
    if (summary) {
      summaries.push(summary)
    }
  }
  return summaries
}

function summaryTabClassName(selected: boolean): string {
  return `inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] leading-4 transition-colors ${
    selected
      ? 'border-amber-500/55 bg-amber-500/20 font-semibold text-amber-800 dark:text-amber-200'
      : 'border-amber-500/20 bg-background/60 text-muted-foreground hover:bg-amber-500/10 hover:text-foreground'
  }`
}

export type BotGroupLeadSummaryDockProps = {
  /** Legacy single-lead input. `summaries` wins when both are given. */
  summary?: BotGroupLeadSummary
  /** One or more lead final answers in pick order; multiple entries get tabs plus an aggregate view. */
  summaries?: readonly BotGroupLeadSummary[]
  onLocate: (operationId: string) => void
  /** Fresh completion: glow near the composer until the owner interacts with a completion surface. */
  completed?: boolean
  onAcknowledge?: () => void
}

/** Keeps the lead Agents' final answers visible after every member settles, even when later replies bury them. */
export function BotGroupLeadSummaryDock({
  summary,
  summaries,
  onLocate,
  completed = false,
  onAcknowledge
}: BotGroupLeadSummaryDockProps): React.JSX.Element | null {
  const entries = summaries && summaries.length > 0 ? summaries : summary ? [summary] : []
  const summaryKey = entries.map((entry) => entry.operationId).join('\u001f')
  const multi = entries.length > 1
  // Unread summaries open once. Summaries already seen on this machine start collapsed on every later mount.
  const [collapsed, setCollapsed] = useState(
    () =>
      entries.length > 0 &&
      entries.every((entry) => hasViewedBotGroupLeadSummary(entry.operationId))
  )
  const [view, setView] = useState<string>(AGGREGATE_VIEW)
  useEffect(() => {
    const ids = summaryKey ? summaryKey.split('\u001f') : []
    const alreadyViewed = ids.length > 0 && ids.every((id) => hasViewedBotGroupLeadSummary(id))
    setCollapsed(alreadyViewed)
    if (!alreadyViewed) {
      // The dock is showing every summary now, so this presentation is the owner's first view of each.
      for (const id of ids) {
        markBotGroupLeadSummaryViewed(id)
      }
    }
  }, [summaryKey])
  const primary = entries[0]
  if (!primary) {
    return null
  }
  const summaryIds = entries.map((entry) => entry.operationId)
  const selectedSummary =
    multi && view !== AGGREGATE_VIEW
      ? entries.find((entry) => entry.operationId === view)
      : undefined
  const effectiveView = multi
    ? view === AGGREGATE_VIEW || selectedSummary
      ? view
      : AGGREGATE_VIEW
    : primary.operationId
  const showingAggregate = multi && effectiveView === AGGREGATE_VIEW
  const activeSummary = multi
    ? showingAggregate
      ? undefined
      : (selectedSummary ?? primary)
    : primary
  const names = entries.map((entry) => entry.botName).join('、')
  const locateSummary = (entry: BotGroupLeadSummary): void => {
    markBotGroupLeadSummaryViewed(entry.operationId)
    onLocate(entry.operationId)
  }
  const selectView = (next: string): void => {
    if (next !== AGGREGATE_VIEW) {
      const selected = entries.find((entry) => entry.operationId === next)
      if (selected) {
        markBotGroupLeadSummaryViewed(selected.operationId)
      }
    }
    setView(next)
  }
  const fallbackSummary = activeSummary ?? primary
  return (
    <section
      data-bot-lead-summary=""
      data-bot-lead-summary-turn={primary.operationId}
      data-bot-lead-summary-count={entries.length}
      data-bot-lead-summary-bots={multi ? entries.map((entry) => entry.botId).join(',') : undefined}
      data-bot-lead-summary-turns={multi ? summaryIds.join(',') : undefined}
      data-bot-lead-view={multi ? effectiveView : undefined}
      data-bot-lead-completion={completed ? 'true' : undefined}
      aria-label="主 Agent 最终汇总"
      onPointerDownCapture={() => {
        for (const entry of entries) {
          markBotGroupLeadSummaryViewed(entry.operationId)
        }
        if (completed) {
          onAcknowledge?.()
        }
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
        {multi ? (
          <span
            data-bot-lead-summary-multi=""
            className="inline-flex shrink-0 items-center rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-700 dark:text-amber-300"
          >
            多主协同 · {entries.length} 位
          </span>
        ) : null}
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
          {multi
            ? `${names} · 所有 Agent 已结束运行`
            : `${primary.botName} · 所有 Agent 已结束运行`}
        </span>
        <div className="ml-auto flex shrink-0 items-center gap-0.5">
          {activeSummary ? (
            <button
              type="button"
              aria-label={
                multi
                  ? `定位到 ${activeSummary.botName} 的最终汇总原文`
                  : '定位到主 Agent 最终汇总原文'
              }
              title={
                multi
                  ? `在会话中定位 ${activeSummary.botName} 的最终回复`
                  : '在会话中定位这条最终回复'
              }
              onClick={() => locateSummary(activeSummary)}
              className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10px] text-muted-foreground transition-colors hover:bg-amber-500/15 hover:text-foreground"
            >
              <LocateFixed aria-hidden className="size-3" />
              查看原文
            </button>
          ) : null}
          <button
            type="button"
            aria-label={collapsed ? '展开主 Agent 最终汇总' : '收起主 Agent 最终汇总'}
            aria-expanded={!collapsed}
            title={collapsed ? '展开最终汇总' : '收起最终汇总'}
            onClick={() => {
              for (const entry of entries) {
                markBotGroupLeadSummaryViewed(entry.operationId)
              }
              setCollapsed((value) => !value)
            }}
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
        <>
          {multi ? (
            <div
              role="group"
              aria-label="切换主 Agent 汇总"
              data-bot-lead-summary-tabs=""
              className="flex flex-wrap items-center gap-1 border-t border-amber-500/20 px-2.5 py-1.5"
            >
              <button
                type="button"
                data-bot-lead-summary-tab="all"
                aria-pressed={effectiveView === AGGREGATE_VIEW}
                onClick={() => selectView(AGGREGATE_VIEW)}
                className={summaryTabClassName(effectiveView === AGGREGATE_VIEW)}
              >
                全部汇总
              </button>
              {entries.map((entry) => (
                <button
                  key={entry.operationId}
                  type="button"
                  data-bot-lead-summary-tab={entry.botId}
                  data-bot-lead-summary-tab-turn={entry.operationId}
                  aria-pressed={effectiveView === entry.operationId}
                  onClick={() => selectView(entry.operationId)}
                  className={summaryTabClassName(effectiveView === entry.operationId)}
                >
                  {entry.botName}
                </button>
              ))}
            </div>
          ) : null}
          <div
            data-bot-lead-summary-body=""
            data-bot-lead-summary-view={multi ? effectiveView : undefined}
            className="scrollbar-sleek max-h-52 overflow-x-hidden overflow-y-auto border-t border-amber-500/20 px-3 py-2 text-foreground/90"
          >
            {showingAggregate ? (
              <div data-bot-lead-summary-aggregate="" className="space-y-3">
                {entries.map((entry, index) => (
                  <div
                    key={entry.operationId}
                    data-bot-lead-summary-item={entry.operationId}
                    data-bot-lead-summary-item-bot={entry.botId}
                    className={index > 0 ? 'border-t border-amber-500/20 pt-2' : undefined}
                  >
                    <div className="mb-1 flex items-center gap-1.5">
                      <span className="min-w-0 truncate text-[11px] font-semibold text-foreground">
                        {entry.botName}
                      </span>
                      <button
                        type="button"
                        aria-label={`定位到 ${entry.botName} 的最终汇总原文`}
                        title={`在会话中定位 ${entry.botName} 的最终回复`}
                        onClick={() => locateSummary(entry)}
                        className="ml-auto inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-amber-500/15 hover:text-foreground"
                      >
                        <LocateFixed aria-hidden className="size-3" />
                        查看原文
                      </button>
                    </div>
                    <NativeChatMarkdown
                      rowKey={`bot-lead-summary:${entry.operationId}`}
                      content={entry.text}
                      variant="document"
                      className="text-xs"
                      renderCodeBlock={NativeChatCodeBlock}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <NativeChatMarkdown
                rowKey={`bot-lead-summary:${fallbackSummary.operationId}`}
                content={fallbackSummary.text}
                variant="document"
                className="text-xs"
                renderCodeBlock={NativeChatCodeBlock}
              />
            )}
          </div>
        </>
      )}
    </section>
  )
}
