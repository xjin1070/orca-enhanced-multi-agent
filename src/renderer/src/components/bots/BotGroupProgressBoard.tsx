import {
  Bot,
  Check,
  ChevronDown,
  Database,
  LoaderCircle,
  Pause,
  RotateCcw,
  Search,
  Square
} from 'lucide-react'
import { useCallback, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/class-names'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { NativeChatEffortSlider } from '@/components/native-chat/session/options/controls/NativeChatEffortSlider'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot as BotRecord } from '../../../../shared/bot-types'
import type { BotGroup as BotGroupRecord } from '../../../../shared/bots/groups/bot-group'
import { formatContextTokenCount } from '../../../../shared/native-chat/native-chat-context-usage-summary'
import { compactionSizeText } from './bot-group-compaction'
import type { BotGroupChildWorkSummary } from './bot-group-child-work'
import { requestBotGroupReviewInbox } from './bot-group-review-inbox'
import {
  botGroupAssignmentDisplayLabel,
  BOT_GROUP_WORKFLOW_LABELS,
  useBotGroupWorkflow,
  workflowActiveLeadBotIds,
  type BotGroupWorkflowAssignment
} from './bot-group-workflow'
import { BotGroupAnnouncement } from './BotGroupAnnouncement'
import { useBotGroupCollaborationSnapshot } from './bot-group-collaboration-store'
import { BotPublicCardsPanel } from './BotPublicCardsPanel'
import { BotGroupMemberContextMenu } from './BotGroupMemberContextMenu'
import { openBotGroupOnboardingTour } from './bot-group-onboarding-state'
import {
  ALL_AGENT_PROGRESS_VIEW_KEY,
  BOT_PROGRESS_VIEW_MODES,
  adaptiveProgressViewMode,
  allAgentsProgressViewMode,
  progressViewModeFor,
  toggledAdaptiveProgressView,
  readBotProgressViewModes,
  unifiedBotProgressViewMode,
  writeBotProgressViewModes,
  type BotProgressViewMode
} from './bot-group-progress-view'
import {
  botGroupMemberSessionSnapshot,
  getBotGroupMemberSessionsRevision,
  resetBotGroupMemberContext,
  setBotGroupMemberEffort,
  setBotGroupMemberModel,
  stopBotGroupMemberSession,
  subscribeBotGroupMemberSessions,
  useBotGroupMemberSession,
  type BotGroupMemberSessionSnapshot
} from './bot-group-member-session'
import type { MemberRead } from './groups/use-bot-group-items'
import {
  botGroupProgressTotals,
  botGroupTaskItems,
  summarizeBotGroupProgress,
  type BotProgressCard,
  type BotProgressStatus
} from './bot-group-progress'

const STATUS_META: Record<BotProgressStatus, { label: string; dot: string; badge: string }> = {
  working: {
    label: '工作中',
    dot: 'bg-emerald-500',
    badge: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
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

/** Compact context-window gauge matching the native bottom status-line visual language. */
function ContextRingIcon({
  percentage,
  className
}: {
  percentage: number
  className?: string
}): React.JSX.Element {
  const size = 15
  const stroke = 1.8
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const filled = Math.min(100, Math.max(0, percentage))
  const tone =
    percentage >= 90
      ? 'text-rose-500'
      : percentage >= 70
        ? 'text-amber-500'
        : 'text-muted-foreground'
  return (
    <svg
      data-bot-context-ring={Math.round(percentage)}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden
      className={cn('shrink-0 -rotate-90', tone, className)}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        className="opacity-25"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - filled / 100)}
      />
    </svg>
  )
}

function MemberSessionDetails({
  sessionId,
  session,
  offline
}: {
  sessionId: string | undefined
  session: BotGroupMemberSessionSnapshot | undefined
  offline: boolean
}): React.JSX.Element | null {
  if (!sessionId) return null
  const status = offline
    ? { label: '专属会话 · 当前离线', tone: 'text-muted-foreground', dot: 'bg-muted-foreground/40' }
    : !session
      ? {
          label: '专属会话 · 等待连接',
          tone: 'text-muted-foreground',
          dot: 'bg-muted-foreground/40'
        }
      : session.status === 'ready'
        ? {
            label: '专属会话持续中',
            tone: 'text-emerald-700 dark:text-emerald-300',
            dot: 'bg-emerald-500'
          }
        : session.status === 'error'
          ? { label: '专属会话异常', tone: 'text-rose-700 dark:text-rose-300', dot: 'bg-rose-500' }
          : {
              label: '专属会话连接中',
              tone: 'text-muted-foreground',
              dot: 'bg-muted-foreground/40'
            }
  const model = session?.modelLabel ?? session?.context?.reportedModel
  const context = session?.context ?? null
  const compaction = session?.latestCompaction ?? null
  return (
    <div
      data-bot-session-details={sessionId}
      className="mt-1 space-y-0.5 rounded bg-muted/35 px-1.5 py-1 text-[11px] leading-4"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', status.dot)} />
        <span className={cn('shrink-0 font-medium', status.tone)}>{status.label}</span>
        {model ? (
          <span className="min-w-0 truncate text-muted-foreground" title={model}>
            · {model}
          </span>
        ) : null}
      </div>
      {session?.modelChoices?.length ? <MemberModelPicker session={session} /> : null}
      {context ? (
        <div
          data-bot-session-context=""
          className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground"
        >
          <span
            className="inline-flex items-center gap-1"
            title={context.estimated ? '上下文用量约值，由上次模型响应估算' : '当前上下文窗口占用'}
          >
            <ContextRingIcon percentage={context.percentage} />
            <span>
              上下文{context.estimated ? '约 ' : ' '}
              {Math.round(context.percentage)}%
            </span>
          </span>
          {context.usedTokens !== null && context.windowTokens !== null ? (
            <span className="inline-flex items-center gap-1" title="已用上下文 tokens / 上下文窗口">
              <Database
                data-bot-context-tokens-icon=""
                aria-hidden
                strokeWidth={1.8}
                className="size-3 shrink-0 opacity-75"
              />
              <span className="tabular-nums">
                {formatContextTokenCount(context.usedTokens)} /{' '}
                {formatContextTokenCount(context.windowTokens)} tokens
              </span>
            </span>
          ) : null}
          {context.estimated ? (
            <span title="由上一次模型响应的真实 token 用量估算，不是压缩阈值">
              · 按上次响应估算
            </span>
          ) : null}
        </div>
      ) : (
        <div className="text-muted-foreground">上下文占用：等待底层上报</div>
      )}
      {context?.autoCompactAtTokens !== undefined ? (
        <div data-bot-session-compact-threshold="" className="text-muted-foreground">
          自动压缩阈值 {formatContextTokenCount(context.autoCompactAtTokens)} tokens · 底层上报
        </div>
      ) : null}
      {session && session.compactions > 0 ? (
        <div data-bot-session-compaction="" className="text-amber-700 dark:text-amber-300">
          上下文已压缩{compaction ? ` · ${compactionSizeText(compaction) ?? '底层已确认'}` : ''}
          {session.compactions > 1 ? ` · 共 ${session.compactions} 次` : ''}
        </div>
      ) : null}
      {session?.canReset ? <MemberResetControl session={session} /> : null}
    </div>
  )
}

/** Emergency stop for one member's current turn only; never resets its context or stops other Agents. */
function MemberStopControl({
  name,
  session
}: {
  name: string
  session: BotGroupMemberSessionSnapshot
}): React.JSX.Element | null {
  const [requested, setRequested] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stopping = requested || session.stopPressed
  const enabled = (session.canStop || stopping) && !stopping
  return (
    <>
      <button
        type="button"
        data-bot-stop-session={session.sessionId}
        data-bot-progress-interactive=""
        aria-label={session.canStop ? `停止 ${name} 当前工作` : `${name} 当前没有可停止的工作`}
        title={
          error ??
          (session.canStop
            ? '停止该 Agent 当前回合；不重置上下文，不影响其他成员'
            : '当前没有可停止的工作；Agent 正在执行时此按钮会亮起并可点击')
        }
        disabled={!enabled}
        onClick={() => {
          setError(null)
          setRequested(true)
          void stopBotGroupMemberSession(session.sessionId).then((outcome) => {
            if (!outcome.accepted) {
              setRequested(false)
              setError(outcome.error ?? '停止失败，请重试。')
            }
          })
        }}
        className={`inline-flex shrink-0 items-center gap-0.5 rounded border px-1.5 py-0.5 text-[9px] font-medium leading-3 transition-colors disabled:cursor-not-allowed ${session.canStop || stopping ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300' : 'border-border/70 bg-background/50 text-muted-foreground opacity-70'} disabled:opacity-60`}
      >
        <Square aria-hidden className="size-2 fill-current" />
        {stopping ? '正在停止…' : '停止'}
      </button>
      {error ? (
        <span role="alert" className="text-[9px] text-rose-600 dark:text-rose-300">
          停止失败
        </span>
      ) : null}
    </>
  )
}

// While the model popover is open, an outside pointer only dismisses it. Suppress the click that
// follows that dismissal so it cannot activate the underlying card or any other control.
let lastModelPickerDismissedAt = 0

function MemberModelPicker({
  session
}: {
  session: BotGroupMemberSessionSnapshot
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [pendingModel, setPendingModel] = useState<string | null>(null)
  const [pendingEffort, setPendingEffort] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const choices = session.modelChoices ?? []
  const efforts = session.effortChoices ?? []
  const locked = session.canSetModel === false
  const currentModel = pendingModel ?? session.selectedModel ?? ''
  const currentLabel =
    choices.find((choice) => choice.value === currentModel)?.label ??
    session.modelLabel ??
    currentModel ??
    '选择模型'
  const lockReason = locked
    ? (session.modelDisabledReason ?? '当前 Agent 不支持在这里切换模型')
    : undefined
  const normalizedQuery = query.trim().toLowerCase()
  const filtered =
    normalizedQuery === ''
      ? choices
      : choices.filter((choice) =>
          `${choice.label} ${choice.value}`.toLowerCase().includes(normalizedQuery)
        )
  const currentEffort = pendingEffort ?? session.selectedEffort ?? efforts[0]?.value ?? ''
  const effortLabel =
    efforts.find((choice) => choice.value === currentEffort)?.label ?? currentEffort
  const busy = pendingModel !== null || pendingEffort !== null
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-1 text-[10px] text-muted-foreground"
      data-bot-model-picker=""
      data-bot-progress-interactive=""
    >
      <span>模型</span>
      {open
        ? createPortal(
            <div
              data-bot-model-scrim=""
              aria-hidden
              className="fixed inset-0 z-[59] cursor-default bg-transparent"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.preventDefault()
                event.stopPropagation()
                lastModelPickerDismissedAt = Date.now()
                setOpen(false)
                setQuery('')
              }}
            />,
            document.body
          )
        : null}
      <Popover
        modal
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) {
            lastModelPickerDismissedAt = Date.now()
            setQuery('')
          }
        }}
      >
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`切换 ${session.agent} 模型${efforts.length ? '与思考强度' : ''}`}
            data-bot-model-select=""
            disabled={locked}
            title={lockReason ?? '搜索并选择模型，可同时调整思考强度'}
            className="inline-flex max-w-52 items-center gap-1 rounded border border-border/80 bg-background/80 px-1.5 py-0.5 text-[10px] text-foreground outline-none transition-colors hover:bg-background disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span className="min-w-0 truncate">{currentLabel}</span>
            {busy ? (
              <LoaderCircle aria-hidden className="size-2.5 shrink-0 animate-spin" />
            ) : (
              <ChevronDown aria-hidden className="size-2.5 shrink-0 text-muted-foreground" />
            )}
          </button>
        </PopoverTrigger>
        <PopoverContent
          onPointerDownOutside={(event) => event.preventDefault()}
          align="start"
          side="bottom"
          sideOffset={4}
          className="w-72 max-w-[calc(100vw-1rem)] p-0"
          data-bot-model-menu=""
        >
          <div className="flex items-center gap-1.5 border-b border-border/70 px-2.5 py-2">
            <Search aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索模型…"
              aria-label="搜索模型"
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div role="listbox" aria-label="可用模型" className="max-h-64 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <div className="px-3 py-3 text-xs text-muted-foreground">没有匹配的模型</div>
            ) : null}
            {filtered.map((choice) => {
              const selected = choice.value === currentModel
              return (
                <button
                  key={choice.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  data-bot-model-option={choice.value}
                  disabled={pendingModel !== null}
                  onClick={() => {
                    if (selected || pendingModel !== null) return
                    setResult(null)
                    setPendingModel(choice.value)
                    void setBotGroupMemberModel(session.sessionId, choice.value).then((outcome) => {
                      setPendingModel(null)
                      if (outcome.accepted) {
                        // A model pick is a complete action: dismiss the menu instead of leaving it over the cards.
                        lastModelPickerDismissedAt = Date.now()
                        setOpen(false)
                        setQuery('')
                      } else {
                        setResult(outcome.error ?? '切换模型失败')
                      }
                    })
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-popover-foreground transition-colors hover:bg-foreground/10 disabled:opacity-60"
                >
                  <span className="min-w-0 flex-1 truncate" title={choice.value}>
                    {choice.label}
                  </span>
                  {selected ? (
                    <Check aria-hidden className="size-3.5 shrink-0 text-sky-400" />
                  ) : null}
                </button>
              )
            })}
          </div>
          {efforts.length > 0 ? (
            <div className="border-t border-border/70 px-3 py-2" data-bot-effort-picker="">
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="text-muted-foreground">思考强度</span>
                <span className="font-medium text-foreground">{effortLabel}</span>
              </div>
              <NativeChatEffortSlider
                stops={efforts.map((choice) => ({ value: choice.value, label: choice.label }))}
                value={currentEffort || undefined}
                onValueChange={(next) => {
                  if (next === currentEffort || pendingEffort !== null) return
                  setResult(null)
                  setPendingEffort(next)
                  void setBotGroupMemberEffort(session.sessionId, next).then((outcome) => {
                    setPendingEffort(null)
                    if (!outcome.accepted) setResult(outcome.error ?? '调整思考强度失败')
                  })
                }}
                ariaLabel="思考强度"
                // Reserve the widest provider label so the track never shifts as effort changes.
                labelSizers={efforts.map((choice) => choice.label)}
                emptyReason="无可用思考档位"
                disabled={session.canSetEffort === false || pendingEffort !== null}
              />
            </div>
          ) : null}
          {result ? (
            <div
              role="alert"
              className="border-t border-border/70 px-3 py-1.5 text-[10px] text-rose-500"
            >
              {result}
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
      {locked ? <span>{lockReason}</span> : null}
    </div>
  )
}

function MemberResetControl({
  session
}: {
  session: BotGroupMemberSessionSnapshot
}): React.JSX.Element {
  const [confirming, setConfirming] = useState(false)
  const [pending, setPending] = useState(false)
  const [result, setResult] = useState<string | null>(null)
  if (session.busy) {
    return (
      <div className="pt-0.5 text-muted-foreground" data-bot-progress-interactive="">
        <button
          type="button"
          disabled
          data-bot-session-reset=""
          data-bot-tour="session-reset"
          className="cursor-not-allowed opacity-60"
        >
          <RotateCcw aria-hidden className="mr-1 inline size-2.5" />
          重置此 Bot 上下文
        </button>
        <span className="ml-1">当前正在执行，结束后可重置</span>
      </div>
    )
  }
  if (!confirming) {
    return (
      <div className="flex flex-wrap items-center gap-1.5 pt-0.5" data-bot-progress-interactive="">
        <button
          type="button"
          data-bot-session-reset=""
          data-bot-tour="session-reset"
          onClick={() => {
            setResult(null)
            setConfirming(true)
          }}
          className="inline-flex items-center gap-1 rounded border border-border/80 bg-background/70 px-1.5 py-0.5 text-[10px] text-foreground transition-colors hover:bg-background"
        >
          <RotateCcw aria-hidden className="size-2.5" />
          重置此 Bot 上下文
        </button>
        {result ? (
          <span role="status" className="text-muted-foreground">
            {result}
          </span>
        ) : null}
      </div>
    )
  }
  return (
    <div
      className="space-y-1 pt-0.5"
      data-bot-progress-interactive=""
      data-bot-session-reset-confirm=""
    >
      <p className="text-muted-foreground">
        仅清空此 Bot 在当前协作组的上下文，不影响它在其他协作组的专属会话。
      </p>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            setPending(true)
            void resetBotGroupMemberContext(session.sessionId).then((outcome) => {
              setPending(false)
              if (outcome.accepted) {
                setConfirming(false)
                setResult('已请求底层重置上下文')
              } else {
                setConfirming(false)
                setResult(outcome.error ?? '底层拒绝了重置请求')
              }
            })
          }}
          className="rounded border border-rose-500/40 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 hover:bg-rose-500/15 disabled:opacity-60 dark:text-rose-300"
        >
          {pending ? '正在请求…' : '确认重置上下文'}
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() => setConfirming(false)}
          className="rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-foreground/5 disabled:opacity-60"
        >
          取消
        </button>
      </div>
    </div>
  )
}

const VIEW_MODE_LABELS: Record<BotProgressViewMode, string> = {
  collapsed: '折叠',
  compact: '精简',
  detailed: '详细'
}

const VIEW_MODE_TITLES: Record<BotProgressViewMode, string> = {
  collapsed: '折叠：只显示名称和状态',
  compact: '精简：只显示任务计数和上下文摘要',
  detailed: '详细：显示任务、专属会话、压缩与重置'
}

function ProgressViewModeControl({
  name,
  mode,
  onChange,
  scope = 'card'
}: {
  name: string
  /** null means visible Agents are mixed; no option is pressed until one is chosen. */
  mode: BotProgressViewMode | null
  onChange: (mode: BotProgressViewMode) => void
  scope?: 'card' | 'all'
}): React.JSX.Element {
  return (
    <span
      role="group"
      aria-label={`${name} 的显示方式`}
      data-bot-progress-view-control={mode ?? 'mixed'}
      data-bot-progress-all-view-control={scope === 'all' ? (mode ?? 'mixed') : undefined}
      data-bot-tour={scope === 'card' ? 'card-view' : undefined}
      className="flex shrink-0 items-center rounded-md bg-muted/70 p-0.5"
    >
      {BOT_PROGRESS_VIEW_MODES.map((option) => {
        const selected = option === mode
        return (
          <button
            key={option}
            type="button"
            aria-pressed={selected}
            aria-label={`${name}：${VIEW_MODE_LABELS[option]}`}
            title={VIEW_MODE_TITLES[option].trim()}
            onClick={() => onChange(option)}
            className={cn(
              'rounded px-1 py-0.5 text-[9px] leading-3 transition-colors',
              selected
                ? 'bg-foreground/15 font-semibold text-foreground shadow-sm'
                : 'text-muted-foreground hover:bg-foreground/5 hover:text-foreground'
            )}
          >
            {VIEW_MODE_LABELS[option]}
          </button>
        )
      })}
    </span>
  )
}

function MemberAssignmentLine({
  assignment,
  waitingForLead
}: {
  assignment: BotGroupWorkflowAssignment | undefined
  waitingForLead: boolean
}): React.JSX.Element | null {
  if (!assignment) {
    return waitingForLead ? (
      <div
        data-bot-assignment="waiting"
        className="mt-1 pl-3 text-[11px] leading-4 text-muted-foreground"
      >
        {waitingForLead ? '分配任务：等待主 Agent 分配' : null}
      </div>
    ) : null
  }
  return (
    <div
      data-bot-assignment={assignment.status}
      className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 pl-3 text-[11px] leading-4"
    >
      <span className="shrink-0 text-muted-foreground">分配任务</span>
      <span className="min-w-0 flex-1 truncate text-foreground" title={assignment.title}>
        {assignment.title}
      </span>
      <span
        className={cn(
          'shrink-0 rounded px-1 py-px text-[9px] font-medium',
          assignment.status === 'running'
            ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
            : assignment.status === 'finished'
              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              : 'bg-muted text-muted-foreground'
        )}
      >
        {botGroupAssignmentDisplayLabel(assignment)}
        {assignment.progress !== undefined ? ` ${assignment.progress}%` : ''}
      </span>
    </div>
  )
}
const CHILD_STATE_LABEL: Record<string, string> = {
  working: '运行中',
  running: '运行中',
  completed: '已完成',
  done: '已完成',
  failed: '失败',
  stopped: '已停止',
  idle: '空闲',
  queued: '排队中',
  'not-run': '未运行',
  unknown: '状态未知'
}

function childStateText(state: string): string {
  return CHILD_STATE_LABEL[state] ?? state
}

/** Upstream native-chat child agents and workflow phases, compact enough for a collaboration card. */
function MemberChildWorkSummary({
  work
}: {
  work: BotGroupChildWorkSummary | undefined
}): React.JSX.Element | null {
  if (!work) return null
  const { subagents, workflows } = work
  if (subagents.total === 0 && workflows.total === 0) return null
  return (
    <div data-bot-child-work-summary="" className="mt-1 min-w-0 space-y-1">
      {workflows.items.map((run) => {
        const total = Math.max(run.total, 1)
        const percent = Math.min(100, Math.round((run.done / total) * 100))
        return (
          <details
            key={run.id}
            data-bot-child-workflow={run.state}
            data-bot-progress-interactive=""
            className="min-w-0 rounded border border-sky-500/20 bg-sky-500/[0.05] px-1.5 py-1"
          >
            <summary className="flex min-w-0 cursor-pointer list-none flex-wrap items-center gap-x-1.5 text-[10px] leading-4 [&::-webkit-details-marker]:hidden">
              <span className="font-medium text-sky-700 dark:text-sky-300">工作流</span>
              <span className="min-w-0 max-w-36 truncate text-foreground" title={run.name}>
                {run.name}
              </span>
              {run.current ? (
                <span
                  className="text-muted-foreground"
                  title={`阶段 ${run.current.position}/${run.current.count}：${run.current.title}`}
                >
                  阶段 {run.current.position}/{run.current.count}
                  {run.current.title ? ` · ${run.current.title}` : ''}
                </span>
              ) : (
                <span className="text-muted-foreground">{childStateText(run.state)}</span>
              )}
              <span className="ml-auto inline-flex items-center gap-1 tabular-nums text-muted-foreground">
                Agent {run.done}/{run.total}
                <span
                  aria-hidden
                  className="inline-block h-1 w-10 overflow-hidden rounded-full bg-muted"
                >
                  <span
                    data-bot-workflow-progress={percent}
                    className={cn(
                      'block h-full rounded-full',
                      run.failed > 0
                        ? 'bg-rose-500'
                        : run.state === 'running'
                          ? 'bg-sky-500'
                          : 'bg-emerald-500'
                    )}
                    style={{ width: `${percent}%` }}
                  />
                </span>
              </span>
            </summary>
            {run.phases.length > 0 ? (
              <div
                data-bot-workflow-phases=""
                className="mt-1 space-y-0.5 border-t border-sky-500/15 pl-2 pt-1 text-[10px] leading-4 text-muted-foreground"
              >
                {run.phases.map((phase, index) => (
                  <div
                    key={`${run.id}:${phase.title}:${index}`}
                    className="flex items-center gap-1.5"
                  >
                    <span
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        phase.state === 'failed'
                          ? 'bg-rose-500'
                          : phase.state === 'running'
                            ? 'bg-sky-500'
                            : phase.state === 'done'
                              ? 'bg-emerald-500'
                              : 'bg-muted-foreground/35'
                      )}
                    />
                    <span className="min-w-0 flex-1 truncate text-foreground/85">
                      {phase.title}
                    </span>
                    <span>{childStateText(phase.state)}</span>
                    <span className="tabular-nums">
                      {phase.done}/{phase.total}
                      {phase.failed > 0 ? ` · 失败 ${phase.failed}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </details>
        )
      })}
      {subagents.total > 0 ? (
        <details
          data-bot-child-workflow="subagents"
          data-bot-progress-interactive=""
          className="min-w-0 rounded border border-violet-500/20 bg-violet-500/[0.05] px-1.5 py-1"
        >
          <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-1.5 text-[10px] leading-4 text-muted-foreground [&::-webkit-details-marker]:hidden">
            <span className="font-medium text-violet-700 dark:text-violet-300">子智能体</span>
            <span>{subagents.total} 个</span>
            {subagents.working > 0 ? (
              <span className="text-violet-700 dark:text-violet-300">
                {subagents.working} 运行中
              </span>
            ) : null}
            {subagents.completed > 0 ? <span>{subagents.completed} 已完成</span> : null}
            {subagents.failed > 0 ? (
              <span className="text-rose-600 dark:text-rose-300">{subagents.failed} 失败</span>
            ) : null}
            {subagents.other > 0 ? <span>{subagents.other} 其他状态</span> : null}
          </summary>
          <div
            data-bot-subagent-list=""
            className="mt-1 space-y-0.5 border-t border-violet-500/15 pl-2 pt-1 text-[10px] leading-4"
          >
            {subagents.items.map((child, index) => (
              <div
                key={`${child.label}:${index}`}
                className="flex items-center gap-1.5 text-muted-foreground"
              >
                <span
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    child.state === 'failed'
                      ? 'bg-rose-500'
                      : child.state === 'working'
                        ? 'bg-violet-500'
                        : child.state === 'completed'
                          ? 'bg-emerald-500'
                          : 'bg-muted-foreground/35'
                  )}
                />
                <span className="min-w-0 flex-1 truncate text-foreground/85" title={child.label}>
                  {child.label}
                </span>
                {child.agentType ? (
                  <span className="max-w-24 truncate opacity-70">{child.agentType}</span>
                ) : null}
                <span>{childStateText(child.state)}</span>
              </div>
            ))}
          </div>
        </details>
      ) : null}
    </div>
  )
}

function CompactProgressSummary({
  card,
  session,
  assignment
}: {
  card: BotProgressCard
  session: BotGroupMemberSessionSnapshot | undefined
  assignment: BotGroupWorkflowAssignment | undefined
}): React.JSX.Element {
  const context = session?.context ?? null
  return (
    <div
      data-bot-progress-compact=""
      className="mt-0.5 flex flex-wrap items-center gap-x-1.5 pl-3 text-[11px] leading-4 text-muted-foreground"
    >
      <span
        title={
          card.inProgress > 0 && card.workingSessions === 0
            ? '任务已开始，但负责人当前没有运行中的会话，等待恢复或回写状态'
            : undefined
        }
      >
        {card.inProgress > 0 && card.workingSessions === 0 ? '待继续' : '进行中'} {card.inProgress}
      </span>
      <span>· 已完成 {card.completed}</span>
      <span>· 未完成 {card.unfinished}</span>
      {context ? (
        <span className="inline-flex items-center gap-1">
          · <ContextRingIcon percentage={context.percentage} className="size-3" />
          上下文
          {context.estimated ? '约 ' : ' '}
          {Math.round(context.percentage)}%
        </span>
      ) : null}
      {session && session.compactions > 0 ? (
        <span className="text-amber-700 dark:text-amber-300">
          · 已压缩{session.compactions > 1 ? ` ${session.compactions} 次` : ''}
        </span>
      ) : null}
      {assignment ? (
        <span data-bot-assignment={assignment.status} className="w-full truncate">
          · {assignment.title}（{botGroupAssignmentDisplayLabel(assignment)}
          {assignment.progress !== undefined ? ` ${assignment.progress}%` : ''}）
        </span>
      ) : null}
      {session?.childWork ? (
        <div className="w-full pl-0.5">
          <MemberChildWorkSummary work={session.childWork} />
        </div>
      ) : null}
    </div>
  )
}
function ProgressCard({
  card,
  bot,
  group,
  sessionId,
  viewMode,
  onViewModeChange,
  onAdaptiveToggle,
  badge,
  assignment,
  waitingForLead
}: {
  card: BotProgressCard
  bot: BotRecord | undefined
  group: BotGroupRecord
  sessionId: string | undefined
  viewMode: BotProgressViewMode
  onViewModeChange: (mode: BotProgressViewMode) => void
  onAdaptiveToggle: () => void
  badge: string | null
  assignment: BotGroupWorkflowAssignment | undefined
  waitingForLead: boolean
}): React.JSX.Element {
  const meta = STATUS_META[card.status]
  const globallyPaused = bot?.paused === true
  const paused =
    globallyPaused || group.members.find((member) => member.botId === bot?.id)?.paused === true
  const pausedLabel = globallyPaused ? '暂停中' : '本群暂停'
  const running = card.status === 'working' || assignment?.status === 'running'
  const session = useBotGroupMemberSession(sessionId)
  const row = (
    <li
      data-bot-progress={card.status}
      data-bot-progress-key={card.key}
      data-bot-progress-view={viewMode}
      tabIndex={0}
      title="点击卡片区域切换详细与原设置"
      onClick={(event) => {
        if (Date.now() - lastModelPickerDismissedAt < 300) return
        if (
          (event.target as Element).closest(
            'button,a,input,select,textarea,label,[role="slider"],[data-bot-model-menu],[data-bot-progress-interactive]'
          )
        )
          return
        onAdaptiveToggle()
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onAdaptiveToggle()
        }
      }}
      className="cursor-pointer rounded-md border border-border/60 bg-background/60 px-2 py-1.5 transition-colors hover:border-border focus-visible:outline-2 focus-visible:outline-amber-500"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          aria-hidden
          data-bot-progress-dot=""
          data-bot-progress-dot-status={card.status}
          className={cn('size-1.5 shrink-0 rounded-full', running ? 'bg-emerald-500' : meta.dot)}
        />
        <span
          className="min-w-0 flex-1 truncate text-xs font-medium text-foreground"
          title={card.name}
        >
          {card.name}
        </span>
        {paused ? (
          <span
            role="status"
            aria-label={pausedLabel}
            title={
              globallyPaused
                ? 'Bot 已全局暂停：所有群聊与 Home Chat 不参与新任务'
                : '仅在当前群聊暂停：保留成员身份，其他群聊与 Home Chat 正常参与新任务'
            }
            data-bot-paused-badge=""
            data-bot-paused-scope={globallyPaused ? 'global' : 'group'}
            className="inline-flex shrink-0 items-center gap-0.5 rounded bg-zinc-500/15 px-1.5 py-0.5 text-[9px] font-medium leading-3 text-zinc-600 dark:text-zinc-300"
          >
            <Pause aria-hidden className="size-2.5 fill-current" />
            {pausedLabel}
          </span>
        ) : null}
        {running ? (
          <span
            role="img"
            aria-label="运行中"
            title="运行中"
            data-bot-running-icon=""
            className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
          >
            <LoaderCircle aria-hidden className="size-3 animate-spin" />
          </span>
        ) : null}
        {badge ? (
          <span
            data-bot-lead-badge=""
            className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold leading-3 text-amber-700 dark:text-amber-300"
          >
            {badge}
          </span>
        ) : null}
        {session ? <MemberStopControl name={card.name} session={session} /> : null}
        <ProgressViewModeControl name={card.name} mode={viewMode} onChange={onViewModeChange} />
        {card.status === 'needs-you' && card.needsYouTasks > 0 && bot ? (
          <button
            type="button"
            data-bot-review-inbox-trigger=""
            title={`查看 ${bot.name} 负责的待验收任务`}
            aria-label={`查看 ${bot.name} 的待验收任务`}
            onClick={(event) => {
              event.stopPropagation()
              requestBotGroupReviewInbox(group.id, bot.id)
            }}
            className={cn(
              'shrink-0 cursor-pointer rounded px-1.5 py-0.5 text-[10px] font-medium leading-4 transition-shadow hover:ring-1 hover:ring-orange-400/60',
              meta.badge
            )}
          >
            {meta.label}
          </button>
        ) : (
          <span
            className={cn(
              'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium leading-4',
              meta.badge
            )}
          >
            {meta.label}
          </span>
        )}
      </div>
      {viewMode === 'collapsed' ? null : viewMode === 'compact' ? (
        <CompactProgressSummary card={card} session={session} assignment={assignment} />
      ) : (
        <>
          <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 pl-3 text-[11px] leading-4 text-muted-foreground">
            <span
              title={
                card.inProgress > 0 && card.workingSessions === 0
                  ? '任务已开始，但负责人当前没有运行中的会话，等待恢复或回写状态'
                  : undefined
              }
            >
              {card.inProgress > 0 && card.workingSessions === 0 ? '待继续' : '进行中'}{' '}
              {card.inProgress}
            </span>
            <span>已完成 {card.completed}</span>
            <span>未完成 {card.unfinished}</span>
            {card.waiting > 0 ? <span>等待 {card.waiting}</span> : null}
            {card.workingSessions > 0 ? (
              <span className="text-amber-700 dark:text-amber-300">
                活动会话 {card.workingSessions}
              </span>
            ) : null}
          </div>
          <MemberAssignmentLine assignment={assignment} waitingForLead={waitingForLead} />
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
          <div className="pl-3">
            <MemberSessionDetails
              sessionId={sessionId}
              session={session}
              offline={card.status === 'offline'}
            />
          </div>
          {session?.childWork ? (
            <div className="pl-3">
              <MemberChildWorkSummary work={session.childWork} />
            </div>
          ) : null}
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
        </>
      )}
    </li>
  )
  return bot ? (
    <BotGroupMemberContextMenu bot={bot} group={group}>
      {row}
    </BotGroupMemberContextMenu>
  ) : (
    row
  )
}

/** Right-sidebar PoC: one live card per Bot with current work, completed and unfinished task counts. */
export function BotGroupProgressBoard({
  members,
  reads,
  group
}: {
  members: readonly BotRecord[]
  reads: readonly MemberRead[]
  group: BotGroupRecord
}): React.JSX.Element | null {
  const collaboration = useBotGroupCollaborationSnapshot(group.id)
  // Subscribe once to the live session store; each card reads its member's current snapshot below.
  // Rerender whenever any member session changes; card status is derived fresh from those snapshots.
  useSyncExternalStore(subscribeBotGroupMemberSessions, getBotGroupMemberSessionsRevision, () => 0)
  const cards = summarizeBotGroupProgress(
    members.map((bot) => {
      const read = reads.find((candidate) => botRefKey(candidate.bot) === botRefKey(bot))
      const sessionId = group.members.find((member) => member.botId === bot.id)?.sessionId
      const session = sessionId ? botGroupMemberSessionSnapshot(sessionId) : undefined
      const taskItems = botGroupTaskItems(
        (collaboration.tasks ?? []).filter((task) => task.assigneeBotId === bot.id)
      )
      return {
        key: `${bot.hostId}:${bot.id}`,
        name: bot.name,
        working: taskItems.length > 0 ? 0 : (read?.working ?? 0),
        liveWorking: session?.isWorking === true || session?.busy === true,
        needsYou: read?.needsYou ?? 0,
        offline: read?.offline ?? false,
        state: read ? read.state : 'loading',
        chatReady: read?.chatReady,
        items: taskItems.length > 0 ? taskItems : (read?.list.items ?? []),
        counts: taskItems.length > 0 ? undefined : read?.list.read?.counts
      }
    })
  )
  const workflow = useBotGroupWorkflow(group.id)
  const [viewModes, setViewModes] = useState(() => readBotProgressViewModes())
  const [adaptiveOverrides, setAdaptiveOverrides] = useState<
    Readonly<Record<string, BotProgressViewMode>>
  >({})
  const clearAdaptiveOverride = useCallback((cardKey: string): void => {
    setAdaptiveOverrides((current) => {
      if (!(cardKey in current)) return current
      const next = { ...current }
      delete next[cardKey]
      return next
    })
  }, [])
  const toggleAdaptive = useCallback(
    (cardKey: string): void => {
      setAdaptiveOverrides((current) => {
        const base = progressViewModeFor(viewModes, cardKey)
        const nextMode = toggledAdaptiveProgressView(base, current[cardKey])
        if (nextMode === undefined) {
          const next = { ...current }
          delete next[cardKey]
          return next
        }
        return { ...current, [cardKey]: nextMode }
      })
    },
    [viewModes]
  )
  const changeViewMode = useCallback(
    (cardKey: string, mode: BotProgressViewMode): void => {
      clearAdaptiveOverride(cardKey)
      setViewModes((current) => {
        if (progressViewModeFor(current, cardKey) === mode) return current
        const next = { ...current, [cardKey]: mode }
        writeBotProgressViewModes(next)
        return next
      })
    },
    [clearAdaptiveOverride]
  )
  const changeAllViewModes = useCallback((mode: BotProgressViewMode): void => {
    setAdaptiveOverrides({})
    setViewModes((current) => {
      if (
        current[ALL_AGENT_PROGRESS_VIEW_KEY] === mode &&
        Object.keys(current).every(
          (key) => key === ALL_AGENT_PROGRESS_VIEW_KEY && current[key] === mode
        )
      ) {
        return current
      }
      const next = allAgentsProgressViewMode(mode)
      writeBotProgressViewModes(next)
      return next
    })
  }, [])
  if (cards.length === 0) return null
  const unifiedViewMode = unifiedBotProgressViewMode(
    viewModes,
    cards.map((card) => card.key)
  )
  const totals = botGroupProgressTotals(cards)
  const localMembers = members.filter((member) => member.hostId === group.hostId)
  // All selected leads in lead mode; only the first executor survives the strict slice inside the helper.
  const workflowLeadIds = workflow ? workflowActiveLeadBotIds(workflow.config) : []
  const workflowLeadLabel = workflowLeadIds
    .map((botId) => members.find((member) => member.id === botId)?.name ?? '未选择')
    .join('、')
  return (
    <div data-bot-collaboration-sidebar="" className="space-y-2">
      <BotGroupAnnouncement group={group} members={localMembers} />
      <BotPublicCardsPanel group={group} members={localMembers} />
      <section
        aria-label="Agent 协作实时进度"
        data-bot-group-progress-board=""
        data-bot-tour="progress-board"
        className="rounded-lg border border-border/70 bg-muted/30 p-2.5"
      >
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <Bot aria-hidden className="size-3.5 text-muted-foreground" />
          <h3 className="text-xs font-semibold text-foreground">Agent 协作</h3>
          <button
            type="button"
            aria-label="打开 Agent 协作新手教程"
            title="新手教程：认识 Agent 协作"
            data-bot-tour="tour-help"
            onClick={() => openBotGroupOnboardingTour()}
            className="inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-border/80 text-[10px] font-semibold leading-none text-muted-foreground transition-colors hover:border-foreground/40 hover:text-foreground"
          >
            ?
          </button>
          <span className="text-[11px] text-muted-foreground">
            {totals.working > 0 ? `${totals.working} 个工作中` : '暂无进行中'}
          </span>
          {totals.needsYou > 0 ? (
            <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-300">
              {totals.needsYou} 个需要你
            </span>
          ) : null}
          <div
            className="ml-auto flex shrink-0 items-center gap-1"
            data-bot-progress-header-views=""
          >
            <span className="text-[10px] text-muted-foreground">全部</span>
            <ProgressViewModeControl
              name="全部 Agent"
              mode={unifiedViewMode}
              onChange={changeAllViewModes}
              scope="all"
            />
          </div>
        </div>
        <div className="mt-0.5 pl-[22px] text-[11px] text-muted-foreground">
          任务合计 · 已完成 {totals.completed} · 未完成 {totals.unfinished}
          {workflow && workflow.config.mode !== 'discuss' ? (
            <span
              data-bot-workflow-active={workflow.config.mode}
              className="ml-1 text-amber-700 dark:text-amber-300"
            >
              · {BOT_GROUP_WORKFLOW_LABELS[workflow.config.mode]}
              {(workflow.config.mode === 'lead' || workflow.config.mode === 'strict') &&
              workflowLeadIds.length > 0
                ? `（${workflow.config.mode === 'strict' ? '执行 Agent' : '主 Agent'}：${workflowLeadLabel}）`
                : ''}
            </span>
          ) : null}
        </div>
        <ul className="mt-2 space-y-1.5">
          {cards.map((card) => {
            const bot = members.find((member) => `${member.hostId}:${member.id}` === card.key)
            const sessionId = bot
              ? group.members.find((member) => member.botId === bot.id)?.sessionId
              : undefined
            return (
              <ProgressCard
                key={card.key}
                card={card}
                bot={bot}
                group={group}
                sessionId={sessionId}
                viewMode={adaptiveProgressViewMode(
                  progressViewModeFor(viewModes, card.key),
                  adaptiveOverrides[card.key]
                )}
                onViewModeChange={(mode) => changeViewMode(card.key, mode)}
                onAdaptiveToggle={() => toggleAdaptive(card.key)}
                badge={
                  workflow && workflowLeadIds.includes(bot?.id ?? '')
                    ? workflow.config.mode === 'lead'
                      ? '主 Agent'
                      : workflow.config.mode === 'strict'
                        ? '执行 Agent'
                        : null
                    : null
                }
                assignment={bot ? workflow?.assignments[bot.id] : undefined}
                waitingForLead={
                  workflow?.config.mode === 'lead' &&
                  (bot === undefined || !workflowLeadIds.includes(bot.id))
                }
              />
            )
          })}
        </ul>
      </section>
    </div>
  )
}
