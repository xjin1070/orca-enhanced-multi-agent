import type { Bot } from '../../shared/bot-types'
import type { BotGroup } from '../../shared/bots/groups/bot-group'
import { botGroupRoomMembers } from '../../shared/bots/groups/bot-group'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'

/** Identity for rules/tools comes from the real Bot; all memory files and records belong to ownerKey/home. */
export type BotWithMemoryOwner = Bot & { memoryOwnerKey?: string }

export type BotSessionActor = {
  bot: BotWithMemoryOwner
  memoryOwnerKey: string
  home: { folder: string; folderWorkspaceId: string }
  seatId: string | null
  groupId: string | null
}

export function actorForSeat(
  bot: Bot,
  seatHome: { seatId: string; folder: string; folderWorkspaceId: string },
  groupId: string | null
): BotSessionActor {
  const ownerKey = `seat:${seatHome.seatId}`
  return {
    bot: {
      ...bot,
      folder: seatHome.folder,
      folderWorkspaceId: seatHome.folderWorkspaceId,
      memoryOwnerKey: ownerKey
    },
    memoryOwnerKey: ownerKey,
    home: { folder: seatHome.folder, folderWorkspaceId: seatHome.folderWorkspaceId },
    seatId: seatHome.seatId,
    groupId
  }
}

export function legacyBotSessionActor(bot: Bot): BotSessionActor {
  return {
    bot,
    memoryOwnerKey: bot.id,
    home: { folder: bot.folder, folderWorkspaceId: bot.folderWorkspaceId },
    seatId: null,
    groupId: null
  }
}

/** Seats are identified by their native session as well as workspace; a reused seatId never borrows another Bot. */
export function botGroupSeatActor(
  groups: readonly BotGroup[],
  bots: readonly Bot[],
  workspaceId: string,
  sessionId: string
): BotSessionActor | null {
  for (const group of groups) {
    for (const member of botGroupRoomMembers(group).flat()) {
      const seat = member.seatHome
      if (
        !seat ||
        member.sessionId !== sessionId ||
        folderWorkspaceKey(seat.folderWorkspaceId) !== workspaceId
      )
        continue
      const original = bots.find((bot) => bot.id === member.botId)
      if (!original) return null
      return actorForSeat(original, seat, group.id)
    }
  }
  return null
}

export function resolveBotSessionActor(args: {
  bots: readonly Bot[]
  groups?: readonly BotGroup[]
  workspaceId: string
  sessionId: string
  legacyByHome?: (workspaceId: string) => Bot | undefined
}): BotSessionActor | null {
  const seat = botGroupSeatActor(args.groups ?? [], args.bots, args.workspaceId, args.sessionId)
  if (seat) return seat
  const bot = args.legacyByHome
    ? args.legacyByHome(args.workspaceId)
    : args.bots.find(
        (candidate) => folderWorkspaceKey(candidate.folderWorkspaceId) === args.workspaceId
      )
  return bot ? legacyBotSessionActor(bot) : null
}
