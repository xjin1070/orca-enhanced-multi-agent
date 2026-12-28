import { ChevronDown } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { Bot as BotRecord } from '../../../../shared/bot-types'
import type { BotGroup as BotGroupRecord } from '../../../../shared/bots/groups/bot-group'
import {
  BOT_GROUP_WORKFLOW_LABELS,
  BOT_GROUP_WORKFLOW_MODES,
  botGroupWorkflowAllowsSubagents,
  setBotGroupAllowSubagents,
  setBotGroupLeadAgent,
  setBotGroupWorkflowMode,
  toggleBotGroupLeadAgent,
  useBotGroupWorkflow,
  workflowLeadBotIds,
  type BotGroupWorkflowConfig,
  type BotGroupWorkflowMode
} from './bot-group-workflow'
import { BotAvatar } from './avatars/BotAvatar'

/** 协作模式选择器：lead 可连续勾选多位主 Agent，strict 仍只允许一位执行 Agent。 */
export function BotGroupWorkflowControl({
  group,
  members
}: {
  group: BotGroupRecord
  members: readonly BotRecord[]
}): React.JSX.Element {
  const workflow = useBotGroupWorkflow(group.id)
  const mode = workflow?.config.mode ?? 'discuss'
  const config: BotGroupWorkflowConfig = workflow?.config ?? {
    mode,
    leadBotIds: [],
    leadBotId: null
  }
  const leadIds = workflowLeadBotIds(config)
  const localMembers = members.filter((member) => member.hostId === group.hostId)
  const localMemberIds = new Set(localMembers.map((member) => member.id))
  const savedLocalLeadIds = leadIds.filter((botId) => localMemberIds.has(botId))
  // strict 模式只把 leadBotIds[0] 当作执行 Agent；lead 模式展示全部已选主 Agent。
  const activeLeadIds = mode === 'strict' ? leadIds.slice(0, 1) : leadIds
  const leadId = activeLeadIds[0] ?? null
  const activeLocalLeads = activeLeadIds
    .map((botId) => localMembers.find((member) => member.id === botId))
    .filter((member): member is BotRecord => Boolean(member))
  const activeLocalLeadLabel = activeLocalLeads.map((member) => member.name).join('、')
  const allowsSubagents = botGroupWorkflowAllowsSubagents(config)
  const selectMode = (next: BotGroupWorkflowMode): void => {
    if (next === 'lead' || next === 'strict') {
      if (savedLocalLeadIds.length > 0) {
        // Keep the whole saved set: multi-lead survives lead↔strict and other mode switches.
        setBotGroupWorkflowMode(group.id, next)
        return
      }
      setBotGroupWorkflowMode(group.id, next, localMembers[0]?.id ?? null)
      return
    }
    // Switching to a non-lead mode must not erase the saved lead set for the next switch back.
    setBotGroupWorkflowMode(group.id, next)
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
          data-bot-subagents={allowsSubagents ? 'allowed' : 'off'}
          aria-pressed={allowsSubagents}
          aria-label="允许成员调用自己的原生子 Agent"
          title={
            allowsSubagents
              ? '已允许成员调用自己的原生子 Agent；点击禁用（实际能力取决于各 Agent 的提供商）'
              : '当前未授权调用原生子 Agent；点击允许（可能增加 token 与调用成本）'
          }
          onClick={() => setBotGroupAllowSubagents(group.id, !allowsSubagents)}
          className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] leading-4 transition-colors ${allowsSubagents ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300' : 'border-border/80 bg-background/80 text-muted-foreground hover:bg-foreground/5'}`}
        >
          子Agent：
          {allowsSubagents ? '允许' : '禁用'}
        </button>
      ) : null}
      {mode === 'lead' || mode === 'strict' ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={mode === 'lead' ? '选择主 Agent' : '选择严格省流执行 Agent'}
              title={
                mode === 'lead'
                  ? '点击选择主 Agent（可多选，菜单内可连续勾选）'
                  : '点击切换执行 Agent'
              }
              data-bot-workflow-lead={leadId ?? ''}
              data-bot-workflow-leads={activeLeadIds.join(',')}
              className="flex max-w-48 shrink-0 items-center gap-1 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-[11px] leading-4 text-amber-700 hover:bg-amber-500/15 dark:text-amber-300"
            >
              <span className="shrink-0 text-[10px] font-medium">
                {mode === 'lead' ? '主 Agent' : '执行 Agent'}
              </span>
              <span
                className="min-w-0 truncate font-semibold"
                title={activeLocalLeadLabel || undefined}
              >
                {activeLocalLeadLabel || '请选择'}
              </span>
              {mode === 'lead' && activeLocalLeads.length > 1 ? (
                <span
                  data-bot-workflow-lead-count={activeLocalLeads.length}
                  className="shrink-0 rounded-full bg-amber-500/20 px-1 text-[10px] font-semibold leading-4"
                >
                  {activeLocalLeads.length}
                </span>
              ) : null}
              <ChevronDown aria-hidden className="size-3 shrink-0" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-60">
            <DropdownMenuLabel>
              {mode === 'lead' ? '选择主 Agent（可多选）' : '选择执行 Agent'}
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {mode === 'lead' ? (
              localMembers.map((member) => {
                const selected = leadIds.includes(member.id)
                return (
                  <DropdownMenuCheckboxItem
                    key={member.id}
                    checked={selected}
                    textValue={member.name}
                    data-bot-workflow-lead-option={member.id}
                    // Keep the menu open so several leads can be picked in one pass.
                    onSelect={(event) => event.preventDefault()}
                    onCheckedChange={() => toggleBotGroupLeadAgent(group.id, member.id)}
                    className="flex items-center gap-2"
                  >
                    <BotAvatar bot={member} className="size-5 shrink-0" />
                    <span className="truncate" title={member.name}>
                      {member.name}
                    </span>
                  </DropdownMenuCheckboxItem>
                )
              })
            ) : (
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
            )}
            {mode === 'lead' && localMembers.length > 1 ? (
              <>
                <DropdownMenuSeparator />
                <div className="px-2 py-1.5 text-[10px] leading-4 text-muted-foreground">
                  可同时勾选多位主 Agent：发送时全部
                  @，要求各自独立拆解、交叉核验关键结论并标注分歧。切到「严格省流」后仅第一位直接回答。
                </div>
              </>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </div>
  )
}

const WORKFLOW_DESCRIPTIONS: Record<BotGroupWorkflowMode, string> = {
  discuss: '保持现有群聊回复方式',
  lead: '由选定的主 Agent 拆解、分配并汇总；可多选多位主 Agent 协同并交叉核验',
  claim: '成员先声明并认领任务，再分工执行',
  arena: '所有成员独立完成同一任务供比较',
  strict:
    '仅一名执行 Agent 直接回答，减少转交与巡检。属于提示词约定，不硬性限制工具调用、步数、输出长度或 token 预算。'
}
