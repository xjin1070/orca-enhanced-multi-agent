import { Pause } from 'lucide-react'
import { botRefKey } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import type { BotGroup } from '../../../../../shared/bots/groups/bot-group'
import { botGroupFaces } from '../../../../../shared/bots/groups/bot-group-face-layout'
import { BotAvatar } from '../avatars/BotAvatar'
import { BotGroupFaces } from './BotGroupFaces'
import { BotGroupMemberContextMenu } from '../BotGroupMemberContextMenu'
import { BotGroupTraceModeControl } from '../BotGroupTraceModeControl'
import { BotGroupTaskPool } from '../BotGroupTaskPool'
import { BotGroupFilePool } from '../BotGroupFilePool'
import type { BotGroupPoolFile } from '../bot-group-file-pool'
import type { useBotGroupFileContexts } from './BotGroupTranscriptOwner'
import { BotGroupWorkflowControl } from '../BotGroupWorkflowControl'
import { useBotGroupMembers } from './use-bot-group-members'

type GroupFileContexts = ReturnType<typeof useBotGroupFileContexts>
const NO_FILE_CONTEXTS: GroupFileContexts = new Map()

export function BotGroupChatHeader({
  group,
  title,
  selectedBotId,
  onSelectBot,
  files = [],
  fileContexts = NO_FILE_CONTEXTS,
  onReferenceFile = () => false,
  onLocateTurn
}: {
  group: BotGroup
  title: string
  /** null: All (the normal room). A Bot id: only that Bot's outputs in this room. */
  selectedBotId: string | null
  onSelectBot: (botId: string | null) => void
  files?: readonly BotGroupPoolFile[]
  fileContexts?: GroupFileContexts
  onReferenceFile?: (path: string) => boolean
  onLocateTurn?: (operationId: string) => boolean
}): React.JSX.Element {
  const members = useBotGroupMembers(group)
  return (
    <header
      data-bot-group-header=""
      className="@container/bot-chat-header relative flex shrink-0 flex-col gap-1 px-2 pb-1.5 pt-0.5 [@container(height<15rem)]/bot-chat-header:gap-0"
    >
      <div className="relative flex h-9 items-center justify-center gap-1.5 [@container(height<15rem)]/bot-chat-header:h-8">
        {members.length ? (
          <BotGroupFaces
            faces={botGroupFaces(members, botRefKey)}
            slot={24}
            className="size-pane-card-header"
            pausedBotIds={
              new Set(
                group.members
                  .filter((member) => member.paused === true)
                  .map((member) => member.botId)
              )
            }
          />
        ) : null}
        <h2
          className="truncate text-[length:min(var(--text-sm),var(--chat-ui-size))] font-medium text-chat-foreground @max-[20rem]/bot-chat-header:text-xs"
          title={title}
        >
          {title}
        </h2>
        <BotGroupTraceModeControl />
        <div className="ml-auto mr-[9rem] flex shrink-0 items-center gap-1">
          <BotGroupTaskPool group={group} members={members} onLocateTurn={onLocateTurn} />
          <BotGroupFilePool files={files} contexts={fileContexts} onReference={onReferenceFile} />
        </div>
      </div>
      {members.length > 0 ? (
        <div
          role="toolbar"
          aria-label="协作模式与 Bot 输出筛选"
          data-bot-group-output-filter=""
          data-bot-tour="output-filter"
          className="flex min-w-0 items-center gap-1 overflow-x-auto pb-0.5"
        >
          <BotGroupWorkflowControl group={group} members={members} />
          <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border/80" />
          <span className="shrink-0 pl-1 pr-0.5 text-[10px] text-muted-foreground">只看</span>
          <button
            type="button"
            aria-pressed={selectedBotId === null}
            title="显示全部消息和 Bot 输出"
            onClick={() => onSelectBot(null)}
            className={cn(
              'shrink-0 rounded-full border px-2 py-0.5 text-[11px] leading-4 transition-colors',
              selectedBotId === null
                ? 'border-foreground/30 bg-foreground/10 font-medium text-foreground'
                : 'border-transparent text-muted-foreground hover:bg-foreground/5 hover:text-foreground'
            )}
          >
            全部
          </button>
          {members.map((bot) => {
            const selected = selectedBotId === bot.id
            const name = bot.name
            const globallyPaused = bot.paused === true
            const paused =
              globallyPaused ||
              group.members.find((member) => member.botId === bot.id)?.paused === true
            const pausedLabel = globallyPaused ? '暂停中' : '本群暂停'
            return (
              <BotGroupMemberContextMenu key={botRefKey(bot)} bot={bot} group={group}>
                <button
                  type="button"
                  aria-pressed={selected}
                  aria-label={`只看 ${name} 的输出`}
                  title={
                    paused
                      ? `${name} · ${pausedLabel}；${globallyPaused ? '所有群聊与 Home Chat 暂停参与新任务' : '仅当前群聊暂停参与新任务，其他群聊不受影响'}`
                      : selected
                        ? `取消筛选 ${name}，回到全部`
                        : `只看 ${name} 的输出`
                  }
                  onClick={() => onSelectBot(selected ? null : bot.id)}
                  className={cn(
                    'flex shrink-0 items-center gap-1 rounded-full border py-0.5 pl-0.5 pr-2 text-[11px] leading-4 transition-colors',
                    selected
                      ? 'border-foreground/30 bg-foreground/10 font-medium text-foreground'
                      : 'border-transparent text-muted-foreground hover:bg-foreground/5 hover:text-foreground'
                  )}
                >
                  <span className="relative inline-flex shrink-0">
                    <BotAvatar
                      bot={bot}
                      className={cn(
                        'size-5 rounded-full text-[10px]',
                        paused && 'opacity-40 saturate-50'
                      )}
                    />
                    {paused ? (
                      <span
                        aria-hidden
                        data-bot-member-paused-mark={bot.id}
                        className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-full bg-background/75 text-foreground"
                      >
                        <Pause className="size-2.5 fill-current" />
                      </span>
                    ) : null}
                  </span>
                  <span className="max-w-28 truncate">{name}</span>
                  {paused ? (
                    <span
                      data-bot-member-paused-label={bot.id}
                      className="shrink-0 rounded bg-zinc-500/15 px-1 text-[9px] font-medium leading-4 text-zinc-600 dark:text-zinc-300"
                    >
                      {pausedLabel}
                    </span>
                  ) : null}
                </button>
              </BotGroupMemberContextMenu>
            )
          })}
        </div>
      ) : null}
    </header>
  )
}
