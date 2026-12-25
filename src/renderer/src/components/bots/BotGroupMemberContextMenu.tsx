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
import { botErrorMessage } from './bot-presentation'
import { openBotSettings } from './bot-settings-open'

/** Right-click menu for a Bot chip inside a group chat; left-click filtering stays untouched. */
export function BotGroupMemberContextMenu({
  bot,
  children
}: {
  bot: Bot
  children: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const togglePaused = (): void => {
    void updateBot(bot, { paused: !bot.paused }).catch((error: unknown) => {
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
        <ContextMenuItem onSelect={togglePaused}>
          {bot.paused ? <Play className="size-3.5" /> : <Pause className="size-3.5" />}
          {bot.paused ? t('bots.row.resume', 'Resume bot') : t('bots.row.pause', 'Pause bot')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
