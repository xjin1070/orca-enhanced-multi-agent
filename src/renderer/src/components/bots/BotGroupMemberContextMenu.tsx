import { Pause, Play, Settings } from 'lucide-react'
import type { ReactNode } from 'react'
import { toast } from 'sonner'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { updateBot } from '@/lib/bot-catalog'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/groups/bot-group'
import { setBotGroupMemberPaused } from '../../lib/bot-group-member-pause'
import { botErrorMessage } from './core/bot-presentation'
import { openBotSettings } from '../../lib/bots/settings/bot-settings-open'

/** Right-click menu for a Bot chip inside a group chat; left-click filtering stays untouched. */
export function BotGroupMemberContextMenu({
  bot,
  group,
  children
}: {
  bot: Bot
  group?: BotGroup
  children: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const groupScopedPaused =
    group?.members.find((member) => member.botId === bot.id)?.paused === true
  const togglePaused = (): void => {
    void updateBot(bot, { paused: !bot.paused }).catch((error: unknown) => {
      toast.error(botErrorMessage(error))
    })
  }
  const toggleGroupPaused = (): void => {
    if (!group) return
    void setBotGroupMemberPaused(group, bot.id, !groupScopedPaused).catch((error: unknown) => {
      toast.error(botErrorMessage(error))
    })
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        <ContextMenuItem onSelect={() => openBotSettings(bot.id)}>
          <Settings className="size-3.5" />
          {t('bots.row.settings', 'Bot settings…')}
        </ContextMenuItem>
        {group ? (
          <ContextMenuItem data-bot-group-pause-toggle onSelect={toggleGroupPaused}>
            {groupScopedPaused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
            {groupScopedPaused ? '恢复当前群聊任务' : '仅在当前群聊暂停'}
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem onSelect={togglePaused}>
          {bot.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
          {bot.paused ? t('bots.row.resume', 'Resume bot') : t('bots.row.pause', 'Pause bot')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
