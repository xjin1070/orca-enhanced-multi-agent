import { ArrowUp, Crown, ListTodo, ShieldCheck, Trophy, Users } from 'lucide-react'
import type { Bot as BotRecord } from '../../../../shared/bot-types'
import type { BotGroup as BotGroupRecord } from '../../../../shared/bots/bot-group'
import { BOT_GROUP_ACTION_LABELS, useBotGroupWorkflow } from './bot-group-workflow'

/** Labeled action shown above the native composer; it submits the composer draft through the normal send path. */
export function BotGroupWorkflowActionBar({
  group,
  members,
  onSubmit
}: {
  group: BotGroupRecord
  members: readonly BotRecord[]
  onSubmit: () => void
}): React.JSX.Element {
  const workflow = useBotGroupWorkflow(group.id)
  const mode = workflow?.config.mode ?? 'discuss'
  const lead = members.find((member) => member.id === workflow?.config.leadBotId)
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
  return (
    <div
      className="mx-auto flex w-full max-w-3xl items-center justify-between gap-2 px-3 pb-1"
      data-bot-workflow-action-bar=""
      data-bot-workflow-action-mode={mode}
    >
      <span className="min-w-0 truncate text-[10px] text-muted-foreground">
        {mode === 'discuss'
          ? '当前为自由讨论，沿用群聊回复设置'
          : mode === 'lead' && lead
            ? `主 Agent：${lead.name} · 成员等待统筹分配`
            : mode === 'strict' && lead
              ? `严格省流：仅 ${lead.name} 回答 · 禁止主动转交与多余巡检`
              : mode === 'claim'
                ? '发出后成员将在群里声明认领（实验性引导）'
                : mode === 'arena'
                  ? '发出后所有成员独立作答（请使用独立交付目录）'
                  : '请选择一位成员作为主 Agent'}
      </span>
      <button
        type="button"
        data-bot-workflow-send={mode}
        aria-label={label}
        title={needsLead ? '请先在顶部选择主 Agent' : '提交输入框里的内容'}
        disabled={needsLead}
        onClick={onSubmit}
        className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${mode === 'discuss' ? 'border border-border bg-background/70 text-foreground hover:bg-foreground/5' : 'bg-amber-500 text-zinc-950 hover:bg-amber-400'}`}
      >
        <Icon aria-hidden className="size-3" />
        {label}
        <ArrowUp aria-hidden className="size-3" />
      </button>
    </div>
  )
}
