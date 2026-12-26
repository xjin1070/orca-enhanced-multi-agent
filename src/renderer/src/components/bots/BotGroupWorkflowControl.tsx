import { ChevronDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { Bot as BotRecord } from '../../../../shared/bot-types'
import type { BotGroup as BotGroupRecord } from '../../../../shared/bots/bot-group'
import {
  BOT_GROUP_WORKFLOW_LABELS,
  BOT_GROUP_WORKFLOW_MODES,
  botGroupWorkflowAllowsSubagents,
  setBotGroupAllowSubagents,
  setBotGroupLeadAgent,
  setBotGroupWorkflowMode,
  useBotGroupWorkflow,
  type BotGroupWorkflowMode
} from './bot-group-workflow'
import { BotAvatar } from './avatars/BotAvatar'

/** Header selector for the experimental collaboration convention of this group. */
export function BotGroupWorkflowControl({
  group,
  members
}: {
  group: BotGroupRecord
  members: readonly BotRecord[]
}): React.JSX.Element {
  const workflow = useBotGroupWorkflow(group.id)
  const mode = workflow?.config.mode ?? 'discuss'
  const leadId = workflow?.config.leadBotId ?? null
  const localMembers = members.filter((member) => member.hostId === group.hostId)
  const leadMember = localMembers.find((member) => member.id === leadId)
  const selectMode = (next: BotGroupWorkflowMode): void => {
    const lead = leadId && localMembers.some((member) => member.id === leadId) ? leadId : null
    setBotGroupWorkflowMode(
      group.id,
      next,
      next === 'lead' || next === 'strict' ? (lead ?? localMembers[0]?.id ?? null) : null
    )
  }
  return (
    <div
      className="flex shrink-0 items-center gap-1"
      data-bot-workflow-control=""
      data-bot-workflow-mode={mode}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-bot-tour="workflow-mode"
            aria-label={`运行模式：${BOT_GROUP_WORKFLOW_LABELS[mode]}`}
            title="选择 Agent 协作的运行模式"
            className="flex shrink-0 items-center gap-1 rounded-full border border-border/80 bg-background/80 px-2 py-0.5 text-[11px] leading-4 text-foreground hover:bg-foreground/5"
          >
            <span className="text-muted-foreground">运行模式</span>
            <span className="font-medium text-foreground">{BOT_GROUP_WORKFLOW_LABELS[mode]}</span>
            <ChevronDown aria-hidden className="size-3 text-muted-foreground" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-64">
          <DropdownMenuLabel>选择协作方式</DropdownMenuLabel>
          {BOT_GROUP_WORKFLOW_MODES.map((option) => (
            <DropdownMenuItem
              key={option}
              onSelect={() => selectMode(option)}
              className="flex items-start gap-2"
            >
              <span
                aria-hidden
                className={`mt-1 size-1.5 shrink-0 rounded-full ${option === mode ? 'bg-amber-500' : 'bg-muted-foreground/30'}`}
              />
              <span className="flex flex-col gap-0.5">
                <span className="text-xs font-medium">{BOT_GROUP_WORKFLOW_LABELS[option]}</span>
                <span className="text-[10px] text-muted-foreground">
                  {WORKFLOW_DESCRIPTIONS[option]}
                </span>
              </span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {mode !== 'discuss' ? (
        <button
          type="button"
          data-bot-subagents={
            botGroupWorkflowAllowsSubagents(workflow?.config ?? { mode, leadBotId: null })
              ? 'allowed'
              : 'off'
          }
          aria-pressed={botGroupWorkflowAllowsSubagents(
            workflow?.config ?? { mode, leadBotId: null }
          )}
          aria-label="允许成员调用自己的原生子 Agent"
          title={
            botGroupWorkflowAllowsSubagents(workflow?.config ?? { mode, leadBotId: null })
              ? '已允许成员调用自己的原生子 Agent；点击禁用（实际能力取决于各 Agent 的提供商）'
              : '当前未授权调用原生子 Agent；点击允许（可能增加 token 与调用成本）'
          }
          onClick={() =>
            setBotGroupAllowSubagents(
              group.id,
              !botGroupWorkflowAllowsSubagents(workflow?.config ?? { mode, leadBotId: null })
            )
          }
          className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] leading-4 transition-colors ${botGroupWorkflowAllowsSubagents(workflow?.config ?? { mode, leadBotId: null }) ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300' : 'border-border/80 bg-background/80 text-muted-foreground hover:bg-foreground/5'}`}
        >
          子Agent：
          {botGroupWorkflowAllowsSubagents(workflow?.config ?? { mode, leadBotId: null })
            ? '允许'
            : '禁用'}
        </button>
      ) : null}
      {mode === 'lead' || mode === 'strict' ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={mode === 'lead' ? '选择主 Agent' : '选择严格省流执行 Agent'}
              title="点击切换负责人"
              data-bot-workflow-lead={leadId ?? ''}
              className="flex max-w-40 shrink-0 items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] leading-4 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
            >
              <span className="shrink-0 text-[10px] font-medium">
                {mode === 'lead' ? '主 Agent' : '执行 Agent'}
              </span>
              <span className="min-w-0 truncate font-semibold">{leadMember?.name ?? '请选择'}</span>
              <ChevronDown aria-hidden className="size-3 shrink-0" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-56">
            <DropdownMenuLabel>
              {mode === 'lead' ? '选择主 Agent' : '选择执行 Agent'}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup
              value={leadId ?? ''}
              onValueChange={(value) => setBotGroupLeadAgent(group.id, value || null)}
            >
              {localMembers.map((member) => (
                <DropdownMenuRadioItem
                  key={member.id}
                  value={member.id}
                  textValue={member.name}
                  indicator="check"
                >
                  <BotAvatar bot={member} className="size-5 shrink-0" />
                  <span className="truncate" title={member.name}>
                    {member.name}
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}

const WORKFLOW_DESCRIPTIONS: Record<BotGroupWorkflowMode, string> = {
  discuss: '保持现有群聊回复方式',
  lead: '由选定的主 Agent 拆解、分配并汇总',
  claim: '成员先声明并认领任务，再分工执行',
  arena: '所有成员独立完成同一任务供比较',
  strict:
    '仅一名执行 Agent 直接回答，减少转交与巡检。属于提示词约定，不硬性限制工具调用、步数、输出长度或 token 预算。'
}
