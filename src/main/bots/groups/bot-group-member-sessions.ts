// The native sessions behind a group's seats: one per bot in each room.
import { randomUUID } from 'node:crypto'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroupMember } from '../../../shared/bots/groups/bot-group'
import { startBotSession } from '../chats/bot-chat-session'
import type { BotGroupRuntime } from './bot-group-runtime'
import type { NewBotGroupSeatPermissions } from '../workspaces/bot-home-permission-sync'
import { closeMemberChat } from '../chats/bot-mail-chat'
import { removeBotGroupSeatHome } from '../workspaces/bot-home-workspace'
import { forgetPendingBotSeat, reservePendingBotSeat } from '../bot-seat-registry'

/** One background native session per bot; if any fails to start, the others close. */
export async function startMembers(
  groups: BotGroupRuntime,
  bots: readonly Bot[],
  permissions: NewBotGroupSeatPermissions
): Promise<BotGroupMember[]> {
  const allocatedHomes: { folder: string; folderWorkspaceId: string; sessionId: string }[] = []
  const started = await Promise.allSettled(
    bots.map(async (bot) => {
      // Opt-in until record/history/tidy/journal are all seat-keyed. New seats get fresh memory; legacy groups stay untouched.
      const isolated = process.env.ORCA_GROUP_SEAT_HOMES === '1'
      const seatId = isolated ? randomUUID() : undefined
      const home = seatId
        ? await groups.runtime.bots.createGroupSeatHome(bot.name, bot.agent, bot, seatId)
        : undefined
      const sessionId = `bot-group-member-${randomUUID()}`
      const releasePending =
        home && seatId
          ? reservePendingBotSeat({ botId: bot.id, sessionId, seatHome: { seatId, ...home } })
          : null
      if (home) allocatedHomes.push({ ...home, sessionId })
      try {
        await startBotSession(groups.runtime, bot, {
          sessionId,
          background: true,
          ...(home ? { seatWorktree: `id:${folderWorkspaceKey(home.folderWorkspaceId)}` } : {})
        })
      } catch (error) {
        releasePending?.()
        throw error
      }
      permissions.record(bot, sessionId)
      return {
        botId: bot.id,
        sessionId,
        ...(home && seatId ? { seatHome: { seatId, ...home } } : {})
      }
    })
  )
  const members = started.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []))
  const failed = started.find((result) => result.status === 'rejected')
  if (failed) {
    await closeSessions(groups, members)
    for (const home of allocatedHomes) forgetPendingBotSeat(home.sessionId)
    await Promise.allSettled(
      allocatedHomes.map((home) => removeBotGroupSeatHome(groups.runtime, home))
    )
    throw failed.reason
  }
  return members
}

export const closeSessions = async (
  groups: BotGroupRuntime,
  sessions: readonly BotGroupMember[]
) => {
  // Settled, so one session that will not close never leaves the others open.
  await Promise.allSettled(sessions.map((member) => closeMemberChat(groups.runtime, member)))
}
