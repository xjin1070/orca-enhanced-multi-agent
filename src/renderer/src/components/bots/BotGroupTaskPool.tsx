import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ListTodo,
  Plus,
  RefreshCw,
  Search,
  Square,
  Check,
  Edit3,
  Pin,
  PinOff,
  X,
  GripVertical,
  Trash2,
  Crown,
  CheckCircle2
} from 'lucide-react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { BotAvatar } from './avatars/BotAvatar'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type {
  BotGroupTask,
  BotGroupTaskStatus
} from '../../../../shared/bots/bot-group-collaboration'
import {
  collaborationActions,
  refreshBotGroupCollaboration,
  useBotGroupCollaboration
} from './bot-group-collaboration-store'
import { subscribeBotGroupReviewInbox } from './bot-group-review-inbox'
import { cn } from '@/lib/class-names'
import {
  acknowledgeBotGroupLeadCompletion,
  useBotGroupLeadCompletion
} from './bot-group-lead-completion'

const STATUS_LABEL: Record<BotGroupTaskStatus, string> = {
  pending: '待分配',
  claimed: '已领取',
  in_progress: '执行中',
  blocked: '等待依赖',
  review: '待验收',
  done: '已完成',
  stopped: '已停止',
  failed: '失败',
  canceled: '已取消'
}
const STATUS_TONE: Record<BotGroupTaskStatus, string> = {
  pending: 'bg-muted text-muted-foreground',
  claimed: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  in_progress: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  blocked: 'bg-violet-500/15 text-violet-700 dark:text-violet-300',
  review: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
  done: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  stopped: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  failed: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  canceled: 'bg-muted text-muted-foreground'
}
const GROUPS: readonly { key: string; title: string; statuses: BotGroupTaskStatus[] }[] = [
  { key: 'pending', title: '待分配', statuses: ['pending'] },
  { key: 'active', title: '已领取 / 执行中', statuses: ['claimed', 'in_progress', 'blocked'] },
  { key: 'review', title: '待验收', statuses: ['review'] },
  { key: 'done', title: '已完成', statuses: ['done'] },
  { key: 'ended', title: '已停止 / 异常', statuses: ['stopped', 'failed', 'canceled'] }
]

function TaskRow({
  group,
  task,
  members,
  onLocateTurn
}: {
  group: BotGroup
  task: BotGroupTask
  members: readonly Bot[]
  onLocateTurn?: (operationId: string) => boolean
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(task.title)
  const [description, setDescription] = useState(task.description)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [askOpen, setAskOpen] = useState(false)
  const [question, setQuestion] = useState('')
  const [askPending, setAskPending] = useState(false)
  const busy = (promise: Promise<unknown>) =>
    void promise.then((result) => {
      if (result === null) setError('操作冲突或被拒绝，请刷新后重试。')
    })
  const update = (patch: Parameters<typeof collaborationActions.updateTask>[3]) => {
    setError(null)
    busy(collaborationActions.updateTask(group, task.id, task.revision, patch))
  }
  const stop = () => busy(collaborationActions.stopTask(group, task.id, task.revision))
  const reviewOperationId =
    task.status === 'review'
      ? (task.review?.operationId ?? `task-report:progress:${task.id}:${task.revision}`)
      : undefined
  const locateReview = (): void => {
    setError(null)
    if (!reviewOperationId || !onLocateTurn?.(reviewOperationId)) {
      setError('暂未找到这条任务的验收回复；请让负责人在群里说明交付内容，或重新提交验收。')
    }
  }
  const sendFollowUp = (): void => {
    const text = question.trim()
    if (!text || askPending) return
    setError(null)
    setAskPending(true)
    void collaborationActions
      .askTaskFollowUp(group, task.id, task.revision, text)
      .then((result) => {
        if (result === null) {
          setError('追加询问失败：任务可能已被更新，请刷新后重试。')
          return
        }
        setQuestion('')
        setAskOpen(false)
      })
      .finally(() => setAskPending(false))
  }
  const assign = task.assigneeBotId
    ? members.find((member) => member.id === task.assigneeBotId)
    : undefined
  return (
    <li
      data-group-task={task.id}
      data-task-status={task.status}
      className="rounded-md border border-border/60 bg-background/60 px-2.5 py-2 text-[11px] leading-4"
    >
      <div className="flex items-start gap-1.5">
        <span
          className={`mt-0.5 shrink-0 rounded px-1.5 py-px text-[10px] ${STATUS_TONE[task.status]}`}
        >
          {STATUS_LABEL[task.status]}
        </span>
        {editing ? (
          <input
            aria-label="任务标题"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            className="min-w-0 flex-1 rounded border border-border bg-background px-1.5 py-0.5 text-foreground outline-none"
          />
        ) : (
          <span className="min-w-0 flex-1 break-words font-medium text-foreground">
            {task.title}
          </span>
        )}
        <button
          type="button"
          aria-label="编辑任务"
          title="编辑任务"
          onClick={() => setEditing(!editing)}
          className="rounded p-0.5 text-muted-foreground hover:bg-foreground/10"
        >
          <Edit3 className="size-3" />
        </button>
      </div>
      {editing ? (
        <div className="mt-1.5 space-y-1">
          <textarea
            aria-label="任务说明"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="任务说明、验收标准…"
            className="min-h-14 w-full rounded border border-border bg-background p-1.5 text-foreground outline-none"
          />
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => {
                update({ title: title.trim() || task.title, description })
                setEditing(false)
              }}
              className="rounded bg-amber-500 px-2 py-0.5 text-[10px] font-medium text-zinc-950"
            >
              保存
            </button>
            <button
              type="button"
              onClick={() => {
                setTitle(task.title)
                setDescription(task.description)
                setEditing(false)
              }}
              className="rounded px-2 py-0.5 text-[10px] text-muted-foreground"
            >
              取消
            </button>
          </div>
        </div>
      ) : task.description ? (
        <p className="mt-1 whitespace-pre-wrap break-words pl-0.5 text-muted-foreground">
          {task.description}
        </p>
      ) : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-muted-foreground">
        <span>负责人</span>
        <Select
          value={task.assigneeBotId ?? '__unassigned__'}
          onValueChange={(value) =>
            update({ assigneeBotId: value === '__unassigned__' ? null : value })
          }
        >
          <SelectTrigger
            aria-label={`${task.title} 负责人`}
            size="xs"
            density="compact"
            className="h-6 min-w-24 max-w-28 gap-1 rounded-md border-border/70 bg-background/70 px-2 py-0 text-[10px] text-foreground shadow-none dark:bg-background/70"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" className="min-w-32">
            <SelectItem value="__unassigned__">未指派</SelectItem>
            {members.map((member) => (
              <SelectItem key={member.id} value={member.id}>
                {member.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {assign ? <BotAvatar bot={assign} className="size-4" /> : null}
        <span className="ml-auto tabular-nums">{task.progress}%</span>
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <div
          role="progressbar"
          aria-label={`${task.title} 进度`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={task.progress}
          className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-background"
        >
          <div
            className="h-full rounded-full bg-amber-500 transition-[width] duration-300"
            style={{ width: `${task.progress}%` }}
          />
        </div>
        {task.progressMode === 'rollup' ? (
          <span
            data-task-progress-mode="rollup"
            title="由子任务按权重自动汇总，不能手动修改"
            className="shrink-0 rounded bg-sky-500/10 px-1.5 py-0.5 text-[9px] text-sky-700 dark:text-sky-300"
          >
            自动汇总
          </span>
        ) : null}
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {task.status === 'pending' ? (
          <button
            type="button"
            disabled={!task.assigneeBotId}
            onClick={() => update({ status: 'claimed' })}
            className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-700 disabled:opacity-40 dark:text-amber-300"
          >
            开始
          </button>
        ) : null}
        {task.status === 'claimed' ? (
          <button
            type="button"
            onClick={() => update({ status: 'in_progress' })}
            className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300"
          >
            开始执行
          </button>
        ) : null}
        {['in_progress', 'blocked'].includes(task.status) ? (
          <button
            type="button"
            onClick={() => update({ status: 'review' })}
            className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] text-cyan-700 dark:text-cyan-300"
          >
            <Check className="mr-0.5 inline size-2.5" />
            提交验收
          </button>
        ) : null}
        {['blocked'].includes(task.status) ? (
          <button
            type="button"
            onClick={() => update({ status: 'in_progress' })}
            className="rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-foreground/10"
          >
            恢复执行
          </button>
        ) : null}
        {task.status === 'review' ? (
          <>
            <button
              type="button"
              onClick={locateReview}
              className="rounded border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
            >
              <Search className="mr-0.5 inline size-2.5" />
              定位验收内容
            </button>
            <button
              type="button"
              onClick={() => update({ status: 'done' })}
              className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300"
            >
              验收通过
            </button>
            <button
              type="button"
              disabled={!task.assigneeBotId}
              onClick={() => {
                setError(null)
                setAskOpen((value) => !value)
              }}
              className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-700 hover:bg-amber-500/20 disabled:opacity-40 dark:text-amber-300"
            >
              追加询问
            </button>
            <button
              type="button"
              onClick={() => update({ status: 'in_progress' })}
              className="rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-foreground/10"
            >
              退回修改
            </button>
          </>
        ) : null}
        {['claimed', 'in_progress', 'blocked'].includes(task.status) ? (
          <button
            type="button"
            onClick={stop}
            className="rounded border border-rose-500/35 px-1.5 py-0.5 text-[10px] text-rose-600 dark:text-rose-300"
          >
            <Square className="mr-0.5 inline size-2 fill-current" />
            停止
          </button>
        ) : null}
        {['done', 'stopped', 'failed', 'canceled'].includes(task.status) ? (
          <button
            type="button"
            onClick={() => update({ status: task.assigneeBotId ? 'claimed' : 'pending' })}
            className="rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-foreground/10"
          >
            <RefreshCw className="mr-0.5 inline size-2.5" />
            重试
          </button>
        ) : null}
        <span className="ml-auto text-[9px] text-muted-foreground">
          权重 {task.weight} · r{task.revision}
        </span>
        <button
          type="button"
          aria-label={confirmDelete ? '确认删除任务' : '删除任务'}
          title={confirmDelete ? '再次点击永久删除这条任务' : '删除任务'}
          onClick={() => {
            if (!confirmDelete) {
              setConfirmDelete(true)
              return
            }
            busy(collaborationActions.deleteTask(group, task.id, task.revision))
          }}
          className={
            confirmDelete
              ? 'inline-flex items-center gap-0.5 rounded bg-rose-500 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-rose-400'
              : 'inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-rose-500/10 hover:text-rose-500'
          }
        >
          <Trash2 className="size-3" />
          {confirmDelete ? '确认删除' : '删除'}
        </button>
      </div>
      {task.status === 'review' && task.review?.summary ? (
        <div
          data-task-review-summary={task.review.operationId}
          className="mt-1.5 rounded-md border border-sky-500/25 bg-sky-500/[0.07] px-2 py-1 text-[10px] leading-4 text-sky-800 dark:text-sky-200"
        >
          <span className="font-medium">验收摘要：</span>
          {task.review.summary.length > 240
            ? `${task.review.summary.slice(0, 240)}…`
            : task.review.summary}
        </div>
      ) : null}
      {task.followUp ? (
        <p
          data-task-follow-up-status={task.followUp.status}
          className={`mt-1.5 rounded-md border px-2 py-1 text-[10px] leading-4 ${
            task.followUp.status === 'discussing'
              ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
              : 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'
          }`}
        >
          {task.followUp.status === 'discussing'
            ? `追加询问已发给 ${assign?.name ?? '负责人'}，等待其与用户讨论并提交决策。`
            : `${assign?.name ?? '负责人'} 的决策已上报主 Agent，任务重新待验收。`}
        </p>
      ) : null}
      {askOpen ? (
        <div className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/[0.06] p-2">
          <textarea
            aria-label={`追加询问 ${task.title}`}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            rows={3}
            maxLength={10000}
            placeholder={`向 ${assign?.name ?? '负责人'} 追问交付细节、设计取舍或修改意见…`}
            className="w-full resize-y rounded-md border border-border/70 bg-background/80 px-2 py-1.5 text-[11px] text-foreground outline-none placeholder:text-muted-foreground/70 focus:border-amber-500/60"
          />
          <div className="mt-1.5 flex items-center gap-1.5">
            <button
              type="button"
              disabled={!question.trim() || askPending}
              onClick={sendFollowUp}
              className="rounded-md bg-amber-500 px-2 py-1 text-[10px] font-medium text-zinc-950 hover:bg-amber-400 disabled:opacity-40"
            >
              {askPending ? '发送中…' : `发送给 ${assign?.name ?? '负责人'}`}
            </button>
            <button
              type="button"
              disabled={askPending}
              onClick={() => {
                setAskOpen(false)
                setQuestion('')
              }}
              className="rounded-md px-2 py-1 text-[10px] text-muted-foreground hover:bg-foreground/10"
            >
              取消
            </button>
            <span className="ml-auto text-[9px] text-muted-foreground">负责人回复会出现在群聊</span>
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1 text-[10px] text-rose-500">
          {error}
        </p>
      ) : null}
    </li>
  )
}

type TaskPoolPrefs = { pinned: boolean; width: number; height: number; sidebarHeight: number }
const TASK_POOL_PREFS_KEY = 'orca.bot-group.task-pool.prefs.v1'
const TASK_POOL_DEFAULT: TaskPoolPrefs = {
  pinned: false,
  width: 420,
  height: 640,
  sidebarHeight: 420
}
const TASK_POOL_MIN_WIDTH = 340
const TASK_POOL_MIN_HEIGHT = 320
const TASK_POOL_TOP = 56
const TASK_POOL_MAX_WIDTH = 760
const TASK_POOL_MAX_HEIGHT = 860
const TASK_POOL_MAX_SIDEBAR_HEIGHT = 760
type DockMode = 'chat-edge' | 'floating' | 'sidebar'
type Point = { x: number; y: number }
type RectLike = {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}
type ResizeEdge = 'left' | 'bottom' | 'corner'
type ResizeSession = {
  edge: ResizeEdge
  startX: number
  startY: number
  startWidth: number
  startHeight: number
  startLeft: number
  startTop: number
  startRight: number
  sidebarDocked: boolean
}
type DragSession = {
  originMode: DockMode
  startX: number
  startY: number
  originX: number
  originY: number
  originHeight: number
  moved: boolean
}
const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), Math.max(min, max))
function readTaskPoolPrefs(): TaskPoolPrefs {
  if (typeof window === 'undefined') return TASK_POOL_DEFAULT
  try {
    const raw = window.localStorage.getItem(TASK_POOL_PREFS_KEY)
    if (!raw) return TASK_POOL_DEFAULT
    const parsed = JSON.parse(raw) as Partial<TaskPoolPrefs>
    return {
      pinned: parsed.pinned === true,
      width: clamp(
        Number(parsed.width) || TASK_POOL_DEFAULT.width,
        TASK_POOL_MIN_WIDTH,
        Math.min(TASK_POOL_MAX_WIDTH, Math.max(TASK_POOL_MIN_WIDTH, window.innerWidth - 8))
      ),
      height: clamp(
        Number(parsed.height) || TASK_POOL_DEFAULT.height,
        TASK_POOL_MIN_HEIGHT,
        Math.min(
          TASK_POOL_MAX_HEIGHT,
          Math.max(TASK_POOL_MIN_HEIGHT, window.innerHeight - TASK_POOL_TOP - 8)
        )
      ),
      sidebarHeight: clamp(
        Number(parsed.sidebarHeight) || TASK_POOL_DEFAULT.sidebarHeight,
        TASK_POOL_MIN_HEIGHT,
        Math.min(
          TASK_POOL_MAX_SIDEBAR_HEIGHT,
          Math.max(TASK_POOL_MIN_HEIGHT, window.innerHeight - 120)
        )
      )
    }
  } catch {
    return TASK_POOL_DEFAULT
  }
}
function viewportRect(): RectLike {
  return {
    left: 0,
    top: 0,
    right: window.innerWidth,
    bottom: window.innerHeight,
    width: window.innerWidth,
    height: window.innerHeight
  }
}
function visibleRect(element: Element | null): RectLike | null {
  if (!element) return null
  const rect = element.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return null
  return {
    left: rect.left,
    top: rect.top,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height
  }
}

export function BotGroupTaskPool({
  group,
  members,
  onLocateTurn
}: {
  group: BotGroup
  members: readonly Bot[]
  onLocateTurn?: (operationId: string) => boolean
}): React.JSX.Element {
  const { snapshot, error } = useBotGroupCollaboration(group)
  const leadCompletion = useBotGroupLeadCompletion(group.id)
  const completionHighlight = leadCompletion !== undefined
  const [open, setOpen] = useState(false)
  const [reviewOnly, setReviewOnly] = useState(false)
  const [reviewAssignee, setReviewAssignee] = useState<string | null>(null)
  const [dock, setDock] = useState<DockMode>('chat-edge')
  const [position, setPosition] = useState<Point>({ x: 0, y: TASK_POOL_TOP })
  const [sidebarSlot, setSidebarSlot] = useState<HTMLElement | null>(null)
  const [prefs, setPrefs] = useState<TaskPoolPrefs>(readTaskPoolPrefs)
  const [resizing, setResizing] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [dropTarget, setDropTarget] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const resizeRef = useRef<ResizeSession | null>(null)
  const dragRef = useRef<DragSession | null>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [assignee, setAssignee] = useState('')
  const [weight, setWeight] = useState('1')
  const tasks = snapshot.tasks
  const done = tasks.filter((task) => task.status === 'done').length
  const active = tasks.filter((task) =>
    ['claimed', 'in_progress', 'blocked'].includes(task.status)
  ).length
  const pending = tasks.filter((task) => task.status === 'pending').length
  const review = tasks.filter((task) => task.status === 'review').length
  const visibleTasks = reviewOnly
    ? tasks.filter(
        (task) =>
          task.status === 'review' && (!reviewAssignee || task.assigneeBotId === reviewAssignee)
      )
    : tasks
  const reviewAssigneeName = reviewAssignee
    ? (members.find((member) => member.id === reviewAssignee)?.name ?? '该负责人')
    : null
  const clearReviewInbox = (): void => {
    setReviewOnly(false)
    setReviewAssignee(null)
  }
  const pinned = prefs.pinned
  const setPinned = (next: boolean): void => setPrefs((current) => ({ ...current, pinned: next }))
  const getChatBounds = (): RectLike =>
    visibleRect(triggerRef.current?.closest('[data-bot-group]') ?? null) ?? viewportRect()
  const getSidebarBounds = (): RectLike | null => {
    if (typeof document === 'undefined') return null
    for (const candidate of document.querySelectorAll('[data-bot-collaboration-sidebar]')) {
      const rect = visibleRect(candidate)
      if (rect) return rect
    }
    return null
  }
  const clampToChat = (point: Point, width: number, height: number): Point => {
    const bounds = getChatBounds()
    return {
      x: clamp(point.x, bounds.left, Math.max(bounds.left, bounds.right - width)),
      y: clamp(point.y, bounds.top, Math.max(bounds.top, bounds.bottom - height))
    }
  }
  const chatEdgePoint = (): Point => {
    const bounds = getChatBounds()
    return {
      x: Math.max(bounds.left, bounds.right - prefs.width),
      y: clamp(
        bounds.top + TASK_POOL_TOP,
        bounds.top,
        Math.max(bounds.top, bounds.bottom - prefs.height)
      )
    }
  }
  const pointerOverSidebar = (
    clientX: number,
    clientY: number,
    sidebar: RectLike | null
  ): boolean =>
    Boolean(
      sidebar &&
      clientX >= sidebar.left - 10 &&
      clientX <= sidebar.right + 10 &&
      clientY >= sidebar.top - 10 &&
      clientY <= sidebar.bottom + 10
    )
  const closePanel = (): void => {
    setOpen(false)
    clearReviewInbox()
    setResizing(false)
    setDragging(false)
    setDropTarget(false)
    resizeRef.current = null
    dragRef.current = null
    setPinned(false)
  }
  const openPanel = (): void => {
    setPosition(chatEdgePoint())
    setDock('chat-edge')
    setOpen(true)
  }
  useEffect(
    () =>
      subscribeBotGroupReviewInbox((request) => {
        if (request.groupId !== group.id) return
        setReviewOnly(true)
        setReviewAssignee(request.botId ?? null)
        openPanel()
      }),
    [group.id]
  )
  const submit = async () => {
    const value = title.trim()
    if (!value) return
    const result = await collaborationActions.createTask(group, {
      title: value,
      description: description.trim(),
      assigneeBotId: assignee || null,
      weight: Number(weight) || 1
    })
    if (result) {
      setTitle('')
      setDescription('')
      setAssignee('')
      setWeight('1')
    }
  }
  useEffect(() => {
    try {
      window.localStorage.setItem(TASK_POOL_PREFS_KEY, JSON.stringify(prefs))
    } catch {
      /* geometry preference is optional */
    }
  }, [prefs])
  useEffect(() => {
    if (!open || dock === 'sidebar') return
    const update = (): void => {
      if (dock === 'chat-edge') setPosition(chatEdgePoint())
      else setPosition((current) => clampToChat(current, prefs.width, prefs.height))
    }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [open, dock, prefs.width, prefs.height])
  useEffect(() => {
    if (!open || dock !== 'sidebar' || typeof document === 'undefined') {
      setSidebarSlot(null)
      return
    }
    const root = [
      ...document.querySelectorAll<HTMLElement>('[data-bot-collaboration-sidebar]')
    ].find((candidate) => visibleRect(candidate) !== null)
    if (!root) {
      setDock('floating')
      setPosition(clampToChat(position, prefs.width, prefs.height))
      return
    }
    const slot = document.createElement('div')
    slot.setAttribute('data-bot-task-pool-slot', '')
    slot.style.width = '100%'
    slot.style.minWidth = '0'
    root.insertBefore(slot, root.firstChild)
    setSidebarSlot(slot)
    return () => {
      slot.remove()
      setSidebarSlot(null)
    }
  }, [open, dock])
  useEffect(() => {
    if (!dropTarget || typeof document === 'undefined') return
    const root = [
      ...document.querySelectorAll<HTMLElement>('[data-bot-collaboration-sidebar]')
    ].find((candidate) => visibleRect(candidate) !== null)
    root?.setAttribute('data-bot-task-pool-drop-target', 'true')
    return () => root?.removeAttribute('data-bot-task-pool-drop-target')
  }, [dropTarget])
  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent): void => {
      if (pinned || dock === 'sidebar' || resizing || dragging) return
      const target = event.target as Node | null
      if (target && (panelRef.current?.contains(target) || triggerRef.current?.contains(target)))
        return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && !resizing && !dragging) closePanel()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open, pinned, dock, resizing, dragging])
  const beginResize =
    (edge: ResizeEdge) =>
    (event: React.MouseEvent<HTMLDivElement>): void => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      const sidebarDocked = dock === 'sidebar'
      const measured = panelRef.current?.getBoundingClientRect()
      const startWidth =
        panelRef.current?.offsetWidth ||
        (measured && measured.width > 0 ? measured.width : prefs.width)
      const startHeight =
        panelRef.current?.offsetHeight ||
        (measured && measured.height > 0
          ? measured.height
          : sidebarDocked
            ? prefs.sidebarHeight
            : prefs.height)
      const startLeft = measured && measured.width > 0 ? measured.left : position.x
      const startTop = measured && measured.height > 0 ? measured.top : position.y
      const session: ResizeSession = {
        edge: sidebarDocked ? 'bottom' : edge,
        startX: event.clientX,
        startY: event.clientY,
        startWidth,
        startHeight,
        startLeft,
        startTop,
        startRight: startLeft + startWidth,
        sidebarDocked
      }
      resizeRef.current = session
      setResizing(true)
      const previousUserSelect = document.body.style.userSelect
      document.body.style.userSelect = 'none'
      const onMouseMove = (moveEvent: MouseEvent): void => {
        moveEvent.preventDefault()
        const bounds = getChatBounds()
        const deltaX = moveEvent.clientX - session.startX
        const deltaY = moveEvent.clientY - session.startY
        if (session.sidebarDocked) {
          const maxHeight = Math.max(
            TASK_POOL_MIN_HEIGHT,
            Math.min(TASK_POOL_MAX_SIDEBAR_HEIGHT, window.innerHeight - 120)
          )
          setPrefs((current) => ({
            ...current,
            sidebarHeight: clamp(session.startHeight + deltaY, TASK_POOL_MIN_HEIGHT, maxHeight)
          }))
          return
        }
        // Horizontal resize is anchored to the right edge: dragging the left border right narrows the card without moving its right side.
        if (session.edge === 'left' || session.edge === 'corner') {
          const rightEdge = Math.min(session.startRight, bounds.right)
          const maxWidthByChat = Math.max(TASK_POOL_MIN_WIDTH, rightEdge - bounds.left)
          const maxWidth = Math.min(TASK_POOL_MAX_WIDTH, maxWidthByChat)
          const nextWidth = clamp(session.startWidth - deltaX, TASK_POOL_MIN_WIDTH, maxWidth)
          setPrefs((current) => ({ ...current, width: nextWidth }))
          setPosition((current) => ({ ...current, x: rightEdge - nextWidth }))
        }
        // Vertical resize is anchored to the top edge and may never extend below the chat pane or beyond the global cap.
        if (session.edge === 'bottom' || session.edge === 'corner') {
          const maxHeightByChat = Math.max(TASK_POOL_MIN_HEIGHT, bounds.bottom - session.startTop)
          const maxHeight = Math.min(TASK_POOL_MAX_HEIGHT, maxHeightByChat)
          const nextHeight = clamp(session.startHeight + deltaY, TASK_POOL_MIN_HEIGHT, maxHeight)
          setPrefs((current) => ({ ...current, height: nextHeight }))
        }
      }
      const finish = (): void => {
        window.removeEventListener('mousemove', onMouseMove)
        window.removeEventListener('mouseup', finish)
        document.body.style.userSelect = previousUserSelect
        resizeRef.current = null
        setResizing(false)
      }
      window.addEventListener('mousemove', onMouseMove, { passive: false })
      window.addEventListener('mouseup', finish)
    }
  const beginDrag = (event: React.MouseEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    if ((event.target as HTMLElement).closest('button,input,select,textarea,a')) return
    const measured = panelRef.current?.getBoundingClientRect()
    const rect =
      measured && measured.width > 0 && measured.height > 0
        ? measured
        : {
            left: position.x,
            top: position.y,
            width: prefs.width,
            height: sidebarDocked ? prefs.sidebarHeight : prefs.height
          }
    event.preventDefault()
    event.stopPropagation()
    const session: DragSession = {
      originMode: dock,
      startX: event.clientX,
      startY: event.clientY,
      originX: rect.left,
      originY: rect.top,
      originHeight: rect.height,
      moved: false
    }
    dragRef.current = session
    setDragging(true)
    const previousUserSelect = document.body.style.userSelect
    const previousCursor = document.body.style.cursor
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'grabbing'
    const onMouseMove = (moveEvent: MouseEvent): void => {
      moveEvent.preventDefault()
      const dx = moveEvent.clientX - session.startX
      const dy = moveEvent.clientY - session.startY
      if (!session.moved && Math.hypot(dx, dy) < 4) return
      const bounds = getChatBounds()
      const sidebar = getSidebarBounds()
      const width = prefs.width
      const height = session.originMode === 'sidebar' ? session.originHeight : prefs.height
      if (!session.moved) {
        session.moved = true
        if (session.originMode === 'sidebar')
          setPrefs((current) => ({ ...current, height: session.originHeight }))
        setDock('floating')
      }
      const overSidebar = pointerOverSidebar(moveEvent.clientX, moveEvent.clientY, sidebar)
      setDropTarget(overSidebar)
      let nextX = session.originX + dx
      let nextY = session.originY + dy
      if (overSidebar && sidebar) {
        nextX = clamp(nextX, sidebar.left - 24, Math.max(sidebar.left - 24, sidebar.right - width))
      } else {
        nextX = clamp(nextX, bounds.left, Math.max(bounds.left, bounds.right - width))
        nextY = clamp(nextY, bounds.top, Math.max(bounds.top, bounds.bottom - height))
      }
      setPosition({ x: nextX, y: nextY })
    }
    const finish = (moveEvent: MouseEvent): void => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', finish)
      document.body.style.userSelect = previousUserSelect
      document.body.style.cursor = previousCursor
      const activeSession = dragRef.current
      dragRef.current = null
      setDragging(false)
      setDropTarget(false)
      if (!activeSession?.moved) return
      const sidebar = getSidebarBounds()
      if (pointerOverSidebar(moveEvent.clientX, moveEvent.clientY, sidebar)) {
        setPinned(true)
        setDock('sidebar')
        return
      }
      const bounds = getChatBounds()
      const width = prefs.width
      const height =
        activeSession.originMode === 'sidebar' ? activeSession.originHeight : prefs.height
      setDock('floating')
      setPinned(true)
      setPosition({
        x: clamp(
          activeSession.originX + moveEvent.clientX - activeSession.startX,
          bounds.left,
          Math.max(bounds.left, bounds.right - width)
        ),
        y: clamp(
          activeSession.originY + moveEvent.clientY - activeSession.startY,
          bounds.top,
          Math.max(bounds.top, bounds.bottom - height)
        )
      })
    }
    window.addEventListener('mousemove', onMouseMove, { passive: false })
    window.addEventListener('mouseup', finish)
  }
  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      data-bot-task-pool-trigger=""
      data-bot-task-pool-complete={completionHighlight ? 'true' : 'false'}
      data-task-pool-review-count={review}
      aria-label={
        completionHighlight
          ? `主 Agent 任务已完成，打开本群任务池（${done}/${tasks.length} 已完成）`
          : review > 0
            ? `任务池：${done}/${tasks.length} 已完成，${review} 项待验收`
            : `任务池：${done}/${tasks.length} 已完成`
      }
      aria-expanded={open}
      title={
        completionHighlight
          ? '主 Agent 任务已完成 · 点击查看任务池'
          : '打开本群任务池（群聊内浮动卡片）'
      }
      onClick={() => {
        if (open) closePanel()
        else openPanel()
      }}
      className={
        completionHighlight
          ? 'flex shrink-0 animate-pulse items-center gap-1 rounded-full border border-amber-400/80 bg-amber-500/15 px-2 py-0.5 text-[11px] leading-4 font-semibold text-amber-500 shadow-[0_0_0_3px_rgba(245,158,11,0.12),0_0_18px_rgba(245,158,11,0.24)]'
          : 'flex shrink-0 items-center gap-1 rounded-full border border-border/80 bg-background/80 px-2 py-0.5 text-[11px] leading-4 text-foreground hover:bg-foreground/5'
      }
    >
      {completionHighlight ? (
        <>
          <Crown aria-hidden className="size-3" />
          主 Agent 已完成
          <span className="font-semibold opacity-80">
            {done}/{tasks.length}
          </span>
        </>
      ) : (
        <>
          <ListTodo aria-hidden className="size-3" />
          任务池{' '}
          <span className="font-semibold">
            {done}/{tasks.length}
          </span>
        </>
      )}
      {review > 0 ? (
        <span
          data-task-pool-review-badge=""
          title={`${review} 项任务等待主人验收`}
          className="rounded-full bg-orange-500 px-1.5 text-[9px] font-bold leading-4 text-white shadow-sm"
        >
          {review}
        </span>
      ) : null}
    </button>
  )
  const sidebarDocked = dock === 'sidebar' && sidebarSlot !== null
  const sidebarOverlay =
    dragging && dropTarget && typeof document !== 'undefined'
      ? (() => {
          const sidebar = getSidebarBounds()
          return sidebar
            ? createPortal(
                <div
                  data-bot-task-pool-drop-overlay=""
                  className="pointer-events-none fixed z-[65] flex items-start justify-center rounded-lg border-2 border-dashed border-amber-500/70 bg-amber-500/[0.07] pt-3 text-[11px] font-medium text-amber-400 shadow-[inset_0_0_24px_rgba(245,158,11,0.08)]"
                  style={{
                    left: sidebar.left,
                    top: sidebar.top,
                    width: sidebar.width,
                    height: sidebar.height
                  }}
                >
                  松开并合并到右侧协作区
                </div>,
                document.body
              )
            : null
        })()
      : null
  const panel =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label="本群任务池"
            aria-modal="false"
            data-bot-task-pool=""
            data-task-pool-dock={dock}
            data-task-pool-pinned={pinned ? 'true' : 'false'}
            data-task-pool-dragging={dragging ? 'true' : 'false'}
            data-task-pool-resizing={resizing ? 'true' : 'false'}
            data-task-pool-completed={completionHighlight ? 'true' : 'false'}
            onWheel={(event) => event.stopPropagation()}
            onPointerDownCapture={() => {
              if (completionHighlight) acknowledgeBotGroupLeadCompletion(group.id)
            }}
            style={
              sidebarDocked
                ? { width: '100%', height: prefs.sidebarHeight }
                : { left: position.x, top: position.y, width: prefs.width, height: prefs.height }
            }
            className={
              sidebarDocked
                ? `relative flex w-full min-w-0 flex-col overflow-hidden rounded-lg border bg-muted/20 text-popover-foreground transition-[border-color,box-shadow] duration-300 ${completionHighlight ? 'border-amber-400/90 ring-2 ring-amber-400/45 shadow-[0_0_0_1px_rgba(245,158,11,0.30),0_0_36px_rgba(245,158,11,0.28),inset_0_0_32px_rgba(245,158,11,0.10)]' : 'border-border/70'} ${resizing ? 'select-none' : ''}`
                : `fixed z-[70] flex flex-col overflow-hidden rounded-xl border bg-floating-surface text-popover-foreground backdrop-blur-2xl transition-[border-color,box-shadow] duration-300 ${dropTarget ? 'border-amber-500/80 ring-2 ring-amber-500/30' : completionHighlight ? 'border-amber-400/90 ring-2 ring-amber-400/45 shadow-[0_0_0_1px_rgba(245,158,11,0.30),0_0_36px_rgba(245,158,11,0.28),inset_0_0_32px_rgba(245,158,11,0.10)]' : 'border-floating-border'} ${dragging ? 'shadow-[0_24px_56px_rgba(0,0,0,0.58),inset_0_1px_0_rgba(255,255,255,0.06)]' : completionHighlight ? 'shadow-[0_0_0_1px_rgba(245,158,11,0.30),0_0_36px_rgba(245,158,11,0.28),inset_0_0_32px_rgba(245,158,11,0.10)]' : 'shadow-[-18px_20px_44px_rgba(0,0,0,0.46),inset_0_1px_0_rgba(255,255,255,0.04)]'} ${resizing ? 'select-none' : ''}`
            }
          >
            <div
              data-task-pool-drag-handle=""
              title={
                sidebarDocked
                  ? '按住标题拖出到群聊任意位置'
                  : '按住标题拖动卡片；拖到右侧协作区可合并'
              }
              onMouseDown={beginDrag}
              className={`flex h-11 shrink-0 cursor-grab select-none items-center gap-1.5 border-b border-border/60 bg-muted/20 px-2.5 active:cursor-grabbing ${sidebarDocked ? 'rounded-t-lg' : ''}`}
            >
              <GripVertical aria-hidden className="size-3.5 shrink-0 text-muted-foreground/65" />
              <ListTodo className="size-4 shrink-0 text-amber-500" />
              <span className="truncate text-sm font-semibold tracking-tight">本群任务池</span>
              <span className="hidden truncate text-[10px] text-muted-foreground xl:inline">
                {sidebarDocked ? '已并入右侧' : '后端实时同步'}
              </span>
              {completionHighlight ? (
                <span
                  data-task-pool-complete-badge=""
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-amber-500"
                >
                  <CheckCircle2 aria-hidden className="size-2.5" />
                  主 Agent 已完成
                </span>
              ) : null}
              <div className="ml-auto flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="刷新任务池"
                  title="刷新任务池"
                  onClick={() => void refreshBotGroupCollaboration(group.id)}
                  className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                >
                  <RefreshCw className="size-3.5" />
                </button>
                {!sidebarDocked ? (
                  <button
                    type="button"
                    aria-label={pinned ? '取消固定任务池' : '固定任务池'}
                    aria-pressed={pinned}
                    title={pinned ? '已固定：点击取消固定' : '固定：固定后可继续操作其他区域'}
                    onClick={() => setPinned(!pinned)}
                    className={`rounded-md p-1.5 transition-colors ${pinned ? 'bg-amber-500/15 text-amber-400 hover:bg-amber-500/20' : 'text-muted-foreground hover:bg-foreground/10 hover:text-foreground'}`}
                  >
                    {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                  </button>
                ) : null}
                <button
                  type="button"
                  aria-label="关闭任务池"
                  title="关闭任务池"
                  onClick={closePanel}
                  className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            </div>
            {sidebarDocked ? (
              <div className="flex shrink-0 items-center gap-1.5 border-b border-amber-500/15 bg-amber-500/[0.06] px-3 py-1 text-[10px] text-amber-500/90">
                <GripVertical className="size-2.5" />
                已并入右侧协作区 · 按住标题可拖回群聊任意位置
              </div>
            ) : pinned ? (
              <div className="flex shrink-0 items-center gap-1.5 border-b border-amber-500/15 bg-amber-500/[0.06] px-3 py-1 text-[10px] text-amber-500/90">
                <Pin className="size-2.5 fill-current" />
                已固定 · 可继续操作其他区域 · 拖标题移动，拖到右侧可合并
              </div>
            ) : (
              <div className="flex shrink-0 items-center gap-1.5 border-b border-border/40 px-3 py-1 text-[10px] text-muted-foreground">
                <span>群聊内浮动 · 拖标题移动，拖到右侧协作区可合并；拖边框调整大小</span>
              </div>
            )}
            <div
              data-task-pool-scroll=""
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 text-xs [scrollbar-color:rgba(161,161,170,0.32)_transparent] [scrollbar-width:thin]"
            >
              <div
                className="rounded-lg border border-border/50 bg-muted/30 p-2.5"
                data-task-progress
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium">总进度</span>
                  <span className="text-base font-semibold tabular-nums">
                    {snapshot.totalProgress}%
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-background">
                  <div
                    className="h-full rounded-full bg-amber-500 transition-[width] duration-300"
                    style={{ width: `${snapshot.totalProgress}%` }}
                  />
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-2 text-[10px] text-muted-foreground">
                  <span>待分配 {pending}</span>
                  <span>执行中 {active}</span>
                  <span>待验收 {review}</span>
                  <span>已完成 {done}</span>
                </div>
              </div>
              <div
                className="mt-2 flex flex-wrap items-center gap-1.5"
                data-task-pool-review-inbox=""
              >
                <button
                  type="button"
                  aria-pressed={!reviewOnly}
                  onClick={clearReviewInbox}
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-[10px] leading-4 transition-colors',
                    !reviewOnly
                      ? 'border-foreground/25 bg-foreground/10 font-medium text-foreground'
                      : 'border-transparent text-muted-foreground hover:bg-foreground/5'
                  )}
                >
                  全部 {tasks.length}
                </button>
                <button
                  type="button"
                  aria-pressed={reviewOnly}
                  onClick={() => {
                    setReviewOnly(true)
                    setReviewAssignee(null)
                  }}
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] leading-4 transition-colors',
                    reviewOnly
                      ? 'border-orange-500/60 bg-orange-500/15 font-semibold text-orange-700 dark:text-orange-300'
                      : 'border-orange-500/25 bg-orange-500/[0.06] text-orange-700 hover:bg-orange-500/10 dark:text-orange-300'
                  )}
                >
                  待验收
                  <span
                    data-task-pool-review-count=""
                    className="rounded-full bg-orange-500 px-1 text-[9px] font-bold leading-4 text-white"
                  >
                    {review}
                  </span>
                </button>
                {reviewOnly && reviewAssigneeName ? (
                  <span
                    data-task-pool-review-assignee=""
                    className="text-[10px] text-muted-foreground"
                  >
                    仅 {reviewAssigneeName} 负责的任务
                  </span>
                ) : null}
                {reviewOnly && reviewAssigneeName ? (
                  <button
                    type="button"
                    onClick={() => setReviewAssignee(null)}
                    className="text-[10px] text-sky-600 hover:underline dark:text-sky-300"
                  >
                    查看全部待验收
                  </button>
                ) : null}
              </div>
              {error ? (
                <div
                  role="alert"
                  className="mt-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-500"
                >
                  {error}
                </div>
              ) : null}
              <div className="mt-3 rounded-lg border border-border/60 bg-background/35 p-2">
                <input
                  aria-label="新任务标题"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="新增任务：标题"
                  className="w-full rounded-md border border-border bg-background/80 px-2 py-1.5 text-xs text-foreground outline-none placeholder:text-muted-foreground/70 focus:border-amber-500/50"
                />
                <textarea
                  aria-label="新任务说明"
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="说明、验收标准（可选）"
                  className="mt-1 min-h-14 w-full resize-y rounded-md border border-border bg-background/80 px-2 py-1.5 text-[11px] text-foreground outline-none placeholder:text-muted-foreground/70 focus:border-amber-500/50"
                />
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                  <Select
                    value={assignee || '__unassigned__'}
                    onValueChange={(value) => setAssignee(value === '__unassigned__' ? '' : value)}
                  >
                    <SelectTrigger
                      aria-label="新任务负责人"
                      size="xs"
                      density="compact"
                      className="h-7 min-w-20 gap-1 rounded-md border-border/70 bg-background/70 px-2 py-0 text-[11px] text-foreground shadow-none dark:bg-background/70"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" className="min-w-32">
                      <SelectItem value="__unassigned__">待分配</SelectItem>
                      {members.map((member) => (
                        <SelectItem key={member.id} value={member.id}>
                          {member.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <label className="flex items-center gap-1 text-[10px] text-muted-foreground">
                    权重
                    <input
                      aria-label="新任务权重"
                      type="number"
                      min={0.1}
                      max={100}
                      step={0.5}
                      value={weight}
                      onChange={(event) => setWeight(event.target.value)}
                      className="w-14 rounded-md border border-border bg-background/80 px-1 py-0.5 text-[11px] text-foreground"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={!title.trim()}
                    onClick={() => void submit()}
                    className="ml-auto inline-flex items-center gap-0.5 rounded-md bg-amber-500 px-2.5 py-1 text-[11px] font-medium text-zinc-950 transition-colors hover:bg-amber-400 disabled:opacity-40"
                  >
                    <Plus className="size-3" />
                    添加任务
                  </button>
                </div>
              </div>
              {tasks.length === 0 ? (
                <p className="mt-3 text-center text-[11px] text-muted-foreground">
                  还没有任务，先添加本群要完成的工作。
                </p>
              ) : null}
              {reviewOnly && visibleTasks.length === 0 ? (
                <p
                  data-task-pool-review-empty=""
                  className="mt-3 rounded-md border border-dashed border-orange-500/30 px-2 py-2 text-center text-[11px] text-muted-foreground"
                >
                  {reviewAssigneeName
                    ? `${reviewAssigneeName} 当前没有待验收任务。`
                    : '当前没有待验收任务。'}
                </p>
              ) : null}
              {GROUPS.map((section) => {
                const items = visibleTasks.filter((task) => section.statuses.includes(task.status))
                if (items.length === 0) return null
                return (
                  <section key={section.key} data-task-group={section.key} className="mt-3">
                    <h4 className="mb-1.5 text-[11px] font-semibold text-muted-foreground">
                      {section.title} <span className="font-normal">· {items.length}</span>
                    </h4>
                    <ul className="space-y-1.5">
                      {items.map((task) => (
                        <TaskRow
                          key={`${task.id}:${task.revision}`}
                          group={group}
                          task={task}
                          members={members}
                          onLocateTurn={onLocateTurn}
                        />
                      ))}
                    </ul>
                  </section>
                )
              })}
            </div>
            {!sidebarDocked ? (
              <div
                data-task-pool-resize="left"
                role="separator"
                aria-label="调整任务池宽度"
                aria-orientation="vertical"
                title="拖动调整宽度"
                onMouseDown={beginResize('left')}
                className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-ew-resize transition-colors hover:bg-amber-500/50"
              />
            ) : null}
            <div
              data-task-pool-resize="bottom"
              role="separator"
              aria-label="调整任务池高度"
              aria-orientation="horizontal"
              title="拖动调整高度"
              onMouseDown={beginResize('bottom')}
              className="absolute inset-x-0 bottom-0 z-20 h-1.5 cursor-ns-resize transition-colors hover:bg-amber-500/50"
            />
            {!sidebarDocked ? (
              <div
                data-task-pool-resize="corner"
                aria-label="同时调整任务池宽度和高度"
                title="拖动调整宽高"
                onMouseDown={beginResize('corner')}
                className="absolute bottom-0 left-0 z-30 size-4 cursor-nesw-resize"
              >
                <svg aria-hidden viewBox="0 0 16 16" className="size-4 text-muted-foreground/45">
                  <path
                    d="M2 9v5h5M2 4v12M4 11v3h3"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.2"
                  />
                </svg>
              </div>
            ) : null}
          </div>,
          sidebarDocked ? sidebarSlot! : document.body
        )
      : null
  return (
    <>
      {trigger}
      {sidebarOverlay}
      {panel}
    </>
  )
}
