import type { ReactNode } from 'react'
import { ArrowUp, Crown, ListTodo, ShieldCheck, Trophy, Users } from 'lucide-react'
import type { Bot as BotRecord } from '../../../../shared/bot-types'
import type { BotGroup as BotGroupRecord } from '../../../../shared/bots/groups/bot-group'
import {
  BOT_GROUP_ACTION_LABELS,
  useBotGroupWorkflow,
  workflowActiveLeadBotIds
} from './bot-group-workflow'

/** Labeled action shown above the native composer; it submits the composer draft through the normal send path. */
export function BotGroupWorkflowActionBar({
  group,
  members,
  onSubmit,
  navigation
}: {
  group: BotGroupRecord
  members: readonly BotRecord[]
  onSubmit: () => void
  /** Optional center control for navigating Agent task turns in the room transcript. */
  navigation?: ReactNode
}): React.JSX.Element {
  const workflow = useBotGroupWorkflow(group.id)
  const mode = workflow?.config.mode ?? 'discuss'
  // lead mode shows every selected lead in pick order; strict only ever shows the first executor.
  const activeLeadIds = workflow ? workflowActiveLeadBotIds(workflow.config) : []
  const leads = activeLeadIds
    .map((botId) => members.find((member) => member.id === botId))
    .filter((member): member is BotRecord => Boolean(member))
  const lead = leads[0]
  const leadNames = leads.map((member) => member.name).join('、')
  const needsLead = (mode === 'lead' || mode === 'strict') && !lead
  const label = needsLead
    ? mode === 'strict'
      ? '先选择执行 Agent'
      : '先选择主 Agent'
    : BOT_GROUP_ACTION_LABELS[mode]
  const Icon =
    mode === 'lead'
      ? Crown
      : mode === 'strict'
        ? ShieldCheck
        : mode === 'claim'
          ? ListTodo
          : mode === 'arena'
            ? Trophy
            : Users
  const status =
    mode === 'discuss'
      ? '自由讨论 · 沿用群聊回复设置'
      : mode === 'lead' && leads.length > 1
        ? `多主协同 · 主 Agent ${leadNames} · 成员等待统筹分配`
        : mode === 'lead' && lead
          ? `主 Agent ${lead.name} · 成员等待统筹分配`
          : mode === 'strict' && lead
            ? `严格省流 · 仅 ${lead.name} 回答`
            : mode === 'claim'
              ? '自主认领 · 成员将在群里声明认领（实验性引导）'
              : mode === 'arena'
                ? '并行评比 · 所有成员独立作答（请使用独立交付目录）'
                : '尚未选择主 Agent'
  const activeTone = mode === 'discuss' ? 'text-muted-foreground' : 'text-amber-500'
  return (
    <div
      className="mx-auto grid w-full min-w-0 max-w-(--chat-content-max-width) grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-2.5 pb-1.5"
      data-bot-workflow-action-bar=""
      data-bot-workflow-action-mode={mode}
      data-bot-workflow-action-leads={leads.map((member) => member.id).join(',')}
    >
      <div
        data-bot-workflow-status=""
        title={status}
        className="flex min-w-0 max-w-full items-center justify-self-start gap-1.5 rounded-full border border-border/60 bg-muted/25 py-1 pl-2 pr-2.5 text-[10px] leading-4 text-muted-foreground"
      >
        <Icon aria-hidden className={`size-3 shrink-0 ${activeTone}`} />
        <span className="min-w-0 truncate">{status}</span>
      </div>
      {navigation}
      <button
        type="button"
        data-bot-workflow-send={mode}
        aria-label={label}
        title={
          needsLead
            ? '请先在顶部选择主 Agent'
            : mode === 'lead' && leads.length > 1
              ? '提交输入框里的内容；将同时 @ 所有主 Agent'
              : '提交输入框里的内容'
        }
        disabled={needsLead}
        onClick={onSubmit}
        className={`inline-flex shrink-0 items-center justify-self-end gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${mode === 'discuss' ? 'border border-border bg-background/70 text-foreground hover:bg-foreground/5' : 'bg-amber-500 text-zinc-950 hover:bg-amber-400'}`}
      >
        <Icon aria-hidden className="size-3" />
        {label}
        <ArrowUp aria-hidden className="size-3" />
      </button>
    </div>
  )
}
