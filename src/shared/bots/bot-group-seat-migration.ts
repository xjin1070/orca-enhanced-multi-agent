import type { BotGroup } from './groups/bot-group'
import { botGroupRoomMembers } from './groups/bot-group'

export type BotGroupSeatMigrationPlan = {
  version: 1
  groupId: string
  groupName: string
  expectedRevision: number
  existingSeatSessionIds: string[]
  legacyMembers: { botId: string; sessionId: string }[]
  memoryPolicy: 'empty' | 'snapshot'
  backupPath: string
  backupDigest: string
  createdAt: number
}

/** Pure planning gate. It never mutates a group and cannot run with unresolved work or no verified backup. */
export function planBotGroupSeatMigration(input: {
  group: BotGroup
  pendingTurns: number
  memoryPolicy: 'empty' | 'snapshot'
  backupPath: string
  backupDigest: string
  now: number
}): BotGroupSeatMigrationPlan {
  const members = botGroupRoomMembers(input.group).flat()
  const existing = members.filter((member) => member.seatHome !== undefined)
  if (existing.length > 0) throw new Error('该群已经有隔离席位，拒绝重复迁移。')
  if (!Number.isSafeInteger(input.pendingTurns) || input.pendingTurns < 0)
    throw new Error('未完成回合计数无效。')
  if (input.pendingTurns > 0)
    throw new Error('该群仍有未完成回合；请先暂停投递并等待或撤回，再生成迁移计划。')
  const backupPath = input.backupPath.trim()
  if (!backupPath) throw new Error('迁移前必须提供独立备份路径。')
  const backupDigest = input.backupDigest.trim().toLowerCase()
  if (!/^[a-f0-9]{64}$/.test(backupDigest)) throw new Error('迁移前必须提供备份的 SHA-256 摘要。')
  if (input.memoryPolicy !== 'empty' && input.memoryPolicy !== 'snapshot')
    throw new Error('未知记忆迁移策略。')
  return {
    version: 1,
    groupId: input.group.id,
    groupName: input.group.name,
    expectedRevision: input.group.revision,
    existingSeatSessionIds: [],
    legacyMembers: members.map((member) => ({ botId: member.botId, sessionId: member.sessionId })),
    memoryPolicy: input.memoryPolicy,
    backupPath,
    backupDigest,
    createdAt: input.now
  }
}

/** Rechecks the plan against the live group immediately before a future atomic switch. */
export function assertBotGroupSeatMigrationPlanCurrent(
  group: BotGroup,
  plan: BotGroupSeatMigrationPlan
): void {
  if (group.revision !== plan.expectedRevision)
    throw new Error('群记录在生成迁移计划后已变化，请重新执行 dry-run。')
  const actual = botGroupRoomMembers(group)
    .flat()
    .map((member) => ({ botId: member.botId, sessionId: member.sessionId }))
  if (JSON.stringify(actual) !== JSON.stringify(plan.legacyMembers))
    throw new Error('成员或会话在迁移计划后发生变化，拒绝切换。')
  if (
    actual.some(
      (member) =>
        botGroupRoomMembers(group)
          .flat()
          .find((entry) => entry.sessionId === member.sessionId)?.seatHome
    )
  )
    throw new Error('活动成员出现席位状态变化，拒绝重复迁移。')
}

export type BotGroupSeatReplacement = {
  oldSessionId: string
  newSessionId: string
  seatHome: NonNullable<BotGroup['members'][number]['seatHome']>
}

/** Pure next-revision construction. Resource allocation, durable writing and rollback belong to the caller. */
export function buildMigratedBotGroupRecord(
  group: BotGroup,
  plan: BotGroupSeatMigrationPlan,
  replacements: readonly BotGroupSeatReplacement[],
  _now: number
): BotGroup {
  assertBotGroupSeatMigrationPlanCurrent(group, plan)
  const all = botGroupRoomMembers(group).flat()
  if (replacements.length !== all.length)
    throw new Error('迁移必须为每个房间的每个成员提供恰好一个新席位。')
  const byOld = new Map<string, BotGroupSeatReplacement>()
  const newSessions = new Set<string>()
  const seatIds = new Set<string>()
  for (const replacement of replacements) {
    if (
      !replacement.oldSessionId ||
      !replacement.newSessionId ||
      replacement.newSessionId === replacement.oldSessionId
    )
      throw new Error('新席位必须使用新的 native session。')
    if (byOld.has(replacement.oldSessionId) || newSessions.has(replacement.newSessionId))
      throw new Error('迁移席位分配出现重复。')
    if (
      !replacement.seatHome.seatId ||
      !replacement.seatHome.folder.startsWith('group-seat-') ||
      !replacement.seatHome.folderWorkspaceId
    )
      throw new Error('席位 Home 信息不完整或不属于 group-seat-*。')
    if (seatIds.has(replacement.seatHome.seatId)) throw new Error('同一席位不能分配给多个成员。')
    byOld.set(replacement.oldSessionId, replacement)
    newSessions.add(replacement.newSessionId)
    seatIds.add(replacement.seatHome.seatId)
  }
  if (all.some((member) => !byOld.has(member.sessionId)))
    throw new Error('迁移缺少某个旧会话的替代席位。')
  const migrateRoom = (members: BotGroup['members']) =>
    members.map((member) => {
      const replacement = byOld.get(member.sessionId)!
      // Runtime pause/stop markers belong to the legacy session; the new seat starts clean in this room.
      return {
        botId: member.botId,
        sessionId: replacement.newSessionId,
        seatHome: replacement.seatHome
      }
    })
  const oldSessionIds = all.map((member) => member.sessionId)
  const next: BotGroup = {
    ...group,
    revision: group.revision + 1,
    members: migrateRoom(group.members),
    ...(group.threads
      ? {
          threads: group.threads.map((thread) => ({
            ...thread,
            members: migrateRoom(thread.members)
          }))
        }
      : {}),
    formerSessionIds: [...new Set([...(group.formerSessionIds ?? []), ...oldSessionIds])]
  }
  return next
}
