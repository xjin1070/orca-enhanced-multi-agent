import { useState } from 'react'
import { ListTodo, Plus, RefreshCw, Square, Check, Edit3 } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { BotAvatar } from './BotAvatar'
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
  members
}: {
  group: BotGroup
  task: BotGroupTask
  members: readonly Bot[]
}): React.JSX.Element {
  const [progress, setProgress] = useState(task.progress)
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(task.title)
  const [description, setDescription] = useState(task.description)
  const [error, setError] = useState<string | null>(null)
  const busy = (promise: Promise<unknown>) =>
    void promise.then((result) => {
      if (result === null) setError('操作冲突或被拒绝，请刷新后重试。')
    })
  const update = (patch: Parameters<typeof collaborationActions.updateTask>[3]) => {
    setError(null)
    busy(collaborationActions.updateTask(group, task.id, task.revision, patch))
  }
  const stop = () => busy(collaborationActions.stopTask(group, task.id, task.revision))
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
        <select
          aria-label={`${task.title} 负责人`}
          value={task.assigneeBotId ?? ''}
          onChange={(event) => update({ assigneeBotId: event.target.value || null })}
          className="max-w-28 rounded border border-border bg-background px-1 py-0.5 text-[10px] text-foreground outline-none"
        >
          <option value="">未指派</option>
          {members.map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
        </select>
        {assign ? <BotAvatar bot={assign} className="size-4" /> : null}
        <span className="ml-auto tabular-nums">{progress}%</span>
      </div>
      <input
        aria-label={`${task.title} 进度`}
        type="range"
        min={0}
        max={100}
        step={5}
        value={progress}
        disabled={task.status === 'done'}
        onChange={(event) => setProgress(Number(event.target.value))}
        onPointerUp={() => update({ progress })}
        onKeyUp={() => update({ progress })}
        className="mt-1 h-1.5 w-full cursor-pointer accent-amber-500 disabled:cursor-default"
      />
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
            onClick={() => update({ status: 'in_progress', progress: Math.max(task.progress, 5) })}
            className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-700 dark:text-amber-300"
          >
            开始执行
          </button>
        ) : null}
        {['in_progress', 'blocked'].includes(task.status) ? (
          <button
            type="button"
            onClick={() => update({ status: 'review', progress: 95 })}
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
              onClick={() => update({ status: 'done', progress: 100 })}
              className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-300"
            >
              验收通过
            </button>
            <button
              type="button"
              onClick={() => update({ status: 'in_progress', progress: 90 })}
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
            onClick={() =>
              update({ status: task.assigneeBotId ? 'claimed' : 'pending', progress: 0 })
            }
            className="rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-foreground/10"
          >
            <RefreshCw className="mr-0.5 inline size-2.5" />
            重试
          </button>
        ) : null}
        <span className="ml-auto text-[9px] text-muted-foreground">
          权重 {task.weight} · r{task.revision}
        </span>
      </div>
      {error ? (
        <p role="alert" className="mt-1 text-[10px] text-rose-500">
          {error}
        </p>
      ) : null}
    </li>
  )
}

export function BotGroupTaskPool({
  group,
  members
}: {
  group: BotGroup
  members: readonly Bot[]
}): React.JSX.Element {
  const { snapshot, error } = useBotGroupCollaboration(group)
  const [open, setOpen] = useState(false)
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
  return (
    <Popover modal open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-bot-task-pool-trigger=""
          aria-label={`任务池：${done}/${tasks.length} 已完成`}
          title="打开本群任务池"
          className="mr-[9rem] ml-auto flex shrink-0 items-center gap-1 rounded-full border border-border/80 bg-background/80 px-2 py-0.5 text-[11px] leading-4 text-foreground hover:bg-foreground/5"
        >
          <ListTodo aria-hidden className="size-3" />
          任务池{' '}
          <span className="font-semibold">
            {done}/{tasks.length}
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="bottom"
        sideOffset={6}
        className="w-[420px] max-w-[calc(100vw-1.5rem)] p-0"
        data-bot-task-pool=""
      >
        <div className="flex items-center gap-2 border-b border-border/70 px-3 py-2">
          <ListTodo className="size-4 text-amber-500" />
          <span className="text-sm font-semibold">本群任务池</span>
          <span className="text-[10px] text-muted-foreground">每 1.5 秒与后端同步</span>
          <button
            type="button"
            aria-label="刷新任务池"
            onClick={() => void refreshBotGroupCollaboration(group.id)}
            className="ml-auto rounded p-1 text-muted-foreground hover:bg-foreground/10"
          >
            <RefreshCw className="size-3" />
          </button>
        </div>
        <div className="max-h-[72vh] overflow-y-auto p-3 text-xs">
          <div className="rounded-lg bg-muted/40 p-2.5" data-task-progress>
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
          {error ? (
            <div
              role="alert"
              className="mt-2 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-500"
            >
              {error}
            </div>
          ) : null}
          <div className="mt-3 rounded-lg border border-border/70 p-2">
            <input
              aria-label="新任务标题"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="新增任务：标题"
              className="w-full rounded border border-border bg-background px-2 py-1.5 text-xs text-foreground outline-none"
            />
            <textarea
              aria-label="新任务说明"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="说明、验收标准（可选）"
              className="mt-1 min-h-14 w-full rounded border border-border bg-background px-2 py-1.5 text-[11px] text-foreground outline-none"
            />
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <select
                aria-label="新任务负责人"
                value={assignee}
                onChange={(event) => setAssignee(event.target.value)}
                className="rounded border border-border bg-background px-1.5 py-1 text-[11px] text-foreground"
              >
                <option value="">待分配</option>
                {members.map((member) => (
                  <option key={member.id} value={member.id}>
                    {member.name}
                  </option>
                ))}
              </select>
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
                  className="w-14 rounded border border-border bg-background px-1 py-0.5 text-[11px] text-foreground"
                />
              </label>
              <button
                type="button"
                disabled={!title.trim()}
                onClick={() => void submit()}
                className="ml-auto inline-flex items-center gap-0.5 rounded bg-amber-500 px-2.5 py-1 text-[11px] font-medium text-zinc-950 disabled:opacity-40"
              >
                <Plus className="size-3" />
                添加任务
              </button>
            </div>
          </div>
          {tasks.length === 0 ? (
            <p className="mt-3 text-center text-muted-foreground">
              还没有任务，先添加本群要完成的工作。
            </p>
          ) : null}
          {GROUPS.map((section) => {
            const items = tasks.filter((task) => section.statuses.includes(task.status))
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
                    />
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
