import type { BotGroup } from '../../shared/bots/bot-group'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { releaseVerifiedGroupMail } from './bot-group-held-mail'
import type { BotGroupRuntime } from './bot-group-runtime'

/** Whether this member's session is paused in its own group. Other groups use other member records. */
export function botGroupMemberPausedForSession(
  groups: BotGroupRuntime,
  sessionId: string
): boolean {
  return groups.store.memberOf(sessionId)?.member.paused === true
}

/** Owner-only group setting: pauses or resumes one Bot in this group without touching bot.paused. */
export async function setBotGroupMemberPaused(
  groups: BotGroupRuntime,
  input: { groupId: string; botId: string; paused: boolean }
): Promise<BotGroup> {
  const updated = await runKeyedSerializedOperation(groups.queues, input.groupId, async () => {
    const previous = groups.store.get(input.groupId)
    if (!previous.members.some((member) => member.botId === input.botId)) {
      throw new Error('This Bot is not a member of this group.')
    }
    const edit = (members: BotGroup['members']) =>
      members.map((member) => {
        if (member.botId !== input.botId) return member
        const { paused: _previousPaused, ...rest } = member
        return input.paused ? { ...rest, paused: true } : rest
      })
    const next: BotGroup = {
      ...previous,
      revision: previous.revision + 1,
      members: edit(previous.members),
      ...(previous.threads
        ? {
            threads: previous.threads.map((thread) => ({
              ...thread,
              members: edit(thread.members)
            }))
          }
        : {})
    }
    groups.store.put(next)
    return next
  })
  groups.changed(updated.id)
  if (!input.paused) {
    releaseVerifiedGroupMail(groups, updated, (error) =>
      console.warn('[bot-groups] could not release scoped-paused member mail', error)
    )
  }
  return updated
}
