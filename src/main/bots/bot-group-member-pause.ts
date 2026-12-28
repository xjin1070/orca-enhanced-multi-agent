import {
  botGroupRoomMembers,
  type BotGroup,
  type BotGroupMember
} from '../../shared/bots/groups/bot-group'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { releaseVerifiedGroupMail } from './groups/bot-group-held-mail'
import type { BotGroupRuntime } from './groups/bot-group-runtime'

export type BotGroupMemberSeat = { member: BotGroupMember; roomId: string }

/** Every seat in the group: the original room first, then each thread's own sessions. */
export function botGroupMemberSeats(group: BotGroup): BotGroupMemberSeat[] {
  return [
    ...group.members.map((member) => ({ member, roomId: '' })),
    ...(group.threads ?? []).flatMap((thread) =>
      thread.members.map((member) => ({ member, roomId: thread.id }))
    )
  ]
}

function appendMemberSeatEvents(
  groups: BotGroupRuntime,
  group: BotGroup,
  kind: 'member.joined' | 'member.left' | 'member.paused',
  seats: readonly BotGroupMemberSeat[],
  now: number,
  revisionScoped: boolean
): number {
  let created = 0
  for (const { member, roomId } of seats) {
    const baseKey = `member:${group.id}:${roomId}:${kind}:${member.sessionId}`
    const result = groups.db.appendTeamEvent({
      groupId: group.id,
      roomId,
      kind,
      actor: { kind: 'owner' },
      entityKind: 'member',
      entityId: member.sessionId,
      entityRevision: group.revision,
      payload: {
        botId: member.botId,
        sessionId: member.sessionId,
        roomId,
        ...(member.seatHome ? { seatId: member.seatHome.seatId } : {}),
        groupRevision: group.revision,
        ...(kind === 'member.paused' ? { paused: true, scope: 'group' } : {})
      },
      sourceKind: 'member',
      sourceKey: revisionScoped ? `${baseKey}:rev:${group.revision}` : baseKey,
      createdAt: now
    })
    if (result.created) {
      created += 1
    }
  }
  return created
}

/** Record seats that really joined (a new group, a new bot, or a thread's fresh sessions). */
export function appendBotGroupMemberJoinedEvents(
  groups: BotGroupRuntime,
  group: BotGroup,
  seats: readonly BotGroupMemberSeat[],
  now = Date.now()
): number {
  return appendMemberSeatEvents(groups, group, 'member.joined', seats, now, false)
}

/** Record seats removed by a membership edit; each old session leaves exactly once. */
export function appendBotGroupMemberLeftEvents(
  groups: BotGroupRuntime,
  group: BotGroup,
  seats: readonly BotGroupMemberSeat[],
  now = Date.now()
): number {
  return appendMemberSeatEvents(groups, group, 'member.left', seats, now, false)
}

/** Record each seat that actually changes to paused in this revision; a repeated pause is not re-emitted. */
export function appendBotGroupMemberPausedEvents(
  groups: BotGroupRuntime,
  previous: BotGroup,
  next: BotGroup,
  botId: string,
  now = Date.now()
): number {
  const wasPaused = new Set(
    botGroupMemberSeats(previous).flatMap(({ member }) =>
      member.paused === true ? [member.sessionId] : []
    )
  )
  const newlyPaused = botGroupMemberSeats(next).filter(
    ({ member }) =>
      member.botId === botId && member.paused === true && !wasPaused.has(member.sessionId)
  )
  return appendMemberSeatEvents(groups, next, 'member.paused', newlyPaused, now, true)
}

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
        if (member.botId !== input.botId) {
          return member
        }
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
    groups.store.transaction(() => {
      groups.store.put(next)
      if (input.paused) {
        // Pausing ends every outstanding operation of this Bot in this group, in all its rooms.
        // Other members, other groups and already completed batches are outside the update.
        groups.db.abandonTeamMemberBatches({
          groupId: next.id,
          memberIds: botGroupRoomMembers(next)
            .flat()
            .filter((member) => member.botId === input.botId)
            .map((member) => member.sessionId),
          now: Date.now()
        })
        appendBotGroupMemberPausedEvents(groups, previous, next, input.botId)
      }
    })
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
