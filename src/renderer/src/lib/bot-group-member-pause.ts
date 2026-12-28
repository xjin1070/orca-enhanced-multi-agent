import type { BotGroup } from '../../../shared/bots/groups/bot-group'
import { callBotGroupRpc } from './bot-group-rpc'

/** Owner-only: pause or resume one Bot in this group; its global paused flag and other groups stay unchanged. */
export async function setBotGroupMemberPaused(
  group: BotGroup,
  botId: string,
  paused: boolean
): Promise<BotGroup> {
  const result = await callBotGroupRpc<{ group: BotGroup }>(group, 'bots.groups.members.pause', {
    groupId: group.id,
    botId,
    paused
  })
  return result.group
}
