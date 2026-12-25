import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, LocateFixed } from 'lucide-react'
import { latestBotGroupTaskAnchor, type BotGroupTaskAnchor } from './bot-group-task-anchors'

/** Locate the newest live Agent task, then step through every visible Agent turn in transcript order. */
export function BotGroupTaskNavigator({
  anchors,
  onNavigate
}: {
  anchors: readonly BotGroupTaskAnchor[]
  onNavigate: (operationId: string) => boolean
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [activeId, setActiveId] = useState<string | null>(null)
  const runningAnchors = useMemo(() => anchors.filter((anchor) => anchor.working), [anchors])
  const activeIndex = activeId
    ? runningAnchors.findIndex((anchor) => anchor.operationId === activeId)
    : -1
  useEffect(() => {
    if (open && activeId !== null && activeIndex < 0) {
      setOpen(false)
      setActiveId(null)
    }
  }, [activeId, activeIndex, open])
  const go = useCallback(
    (anchor: BotGroupTaskAnchor | undefined): boolean => {
      if (!anchor || !onNavigate(anchor.operationId)) return false
      setActiveId(anchor.operationId)
      return true
    },
    [onNavigate]
  )
  const locateLatest = (): void => {
    if (go(latestBotGroupTaskAnchor(runningAnchors))) setOpen(true)
  }
  const previous = activeIndex > 0 ? runningAnchors[activeIndex - 1] : undefined
  const next = activeIndex >= 0 ? runningAnchors[activeIndex + 1] : undefined
  return (
    <div
      data-bot-task-navigator=""
      className="flex min-w-0 shrink items-center justify-center gap-1.5"
    >
      <button
        type="button"
        data-bot-task-navigator-locate=""
        aria-label="定位到最近运行中的 Agent 任务"
        aria-pressed={open}
        title={
          runningAnchors.length > 0
            ? '定位到最近仍在运行的 Agent 任务；上下箭头只切换其他运行中任务'
            : '当前没有正在运行的 Agent 任务'
        }
        disabled={runningAnchors.length === 0}
        onClick={locateLatest}
        className={`inline-flex min-w-0 items-center gap-1 rounded-full border px-2 py-1 text-[10px] leading-4 transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${open ? 'border-amber-500/45 bg-amber-500/10 text-foreground' : 'border-border/60 bg-muted/25 text-muted-foreground hover:bg-foreground/5 hover:text-foreground'}`}
      >
        <LocateFixed aria-hidden className="size-3 shrink-0 text-amber-500" />
        <span className="truncate">定位到最近运行中任务</span>
      </button>
      {open ? (
        <div
          role="group"
          aria-label="切换 Agent 任务"
          data-bot-task-navigator-arrows=""
          className="flex shrink-0 items-center gap-0.5 rounded-full border border-border/60 bg-muted/25 p-0.5"
        >
          <button
            type="button"
            aria-label="上一个 Agent 任务"
            title={previous ? `上一个运行中任务：${previous.botName}` : '已经是第一个运行中任务'}
            disabled={!previous}
            onClick={() => go(previous)}
            className="inline-flex size-4.5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground disabled:cursor-not-allowed disabled:bg-transparent disabled:text-muted-foreground/30"
          >
            <ChevronUp aria-hidden className="size-3" />
          </button>
          <button
            type="button"
            aria-label="下一个 Agent 任务"
            title={next ? `下一个运行中任务：${next.botName}` : '已经是最后一个运行中任务'}
            disabled={!next}
            onClick={() => go(next)}
            className="inline-flex size-4.5 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground disabled:cursor-not-allowed disabled:bg-transparent disabled:text-muted-foreground/30"
          >
            <ChevronDown aria-hidden className="size-3" />
          </button>
        </div>
      ) : null}
    </div>
  )
}
