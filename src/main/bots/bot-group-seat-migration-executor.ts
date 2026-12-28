import type { BotGroup } from '../../shared/bots/groups/bot-group'
import { botGroupRoomMembers } from '../../shared/bots/groups/bot-group'
import {
  buildMigratedBotGroupRecord,
  type BotGroupSeatMigrationPlan,
  type BotGroupSeatReplacement
} from '../../shared/bots/bot-group-seat-migration'

export type MigrateBotGroupSeatsDeps = {
  /** Must reject on missing, changed or digest-invalid backup. */
  verifyBackup: () => Promise<void>
  /** Allocates and starts a brand-new native seat; throws unless session is actually usable. */
  createSeat: (input: { botId: string; oldSessionId: string }) => Promise<BotGroupSeatReplacement>
  /** Durable CAS switch from old group revision to next. Throws when the update was not committed. */
  commit: (next: BotGroup, previousRevision: number) => Promise<void>
  /** Safe after createSeat resolved; used only when this migration must roll back. */
  closeStartedSeat: (replacement: BotGroupSeatReplacement) => Promise<void>
  removeSeatHome: (replacement: BotGroupSeatReplacement) => Promise<void>
  now: () => number
}

/** Coordinates resources around one atomic group-record switch. Does not create native sessions itself. */
export async function migrateBotGroupSeats(
  group: BotGroup,
  plan: BotGroupSeatMigrationPlan,
  deps: MigrateBotGroupSeatsDeps
): Promise<BotGroup> {
  if (plan.version !== 1 || plan.groupId !== group.id) {
    throw new Error('迁移计划与目标群不匹配，拒绝执行。')
  }
  if (plan.memoryPolicy !== 'empty') {
    throw new Error('当前受控迁移仅支持 empty（新席位空记忆）；snapshot 记忆复制尚未实现。')
  }
  if (!plan.backupPath.trim() || !/^[a-f0-9]{64}$/.test(plan.backupDigest.trim().toLowerCase())) {
    throw new Error('迁移计划缺少有效的备份路径或 SHA-256 摘要。')
  }
  await deps.verifyBackup()
  const legacy = botGroupRoomMembers(group).flat()
  if (legacy.some((member) => member.seatHome)) {
    throw new Error('该群已有隔离席位，拒绝重复迁移。')
  }
  const replacements: BotGroupSeatReplacement[] = []
  let committed = false
  const rollback = async () => {
    for (const replacement of replacements.toReversed()) {
      await deps.closeStartedSeat(replacement).catch(() => undefined)
      await deps.removeSeatHome(replacement).catch(() => undefined)
    }
  }
  try {
    for (const member of legacy) {
      const replacement = await deps.createSeat({
        botId: member.botId,
        oldSessionId: member.sessionId
      })
      replacements.push(replacement)
    }
    const next = buildMigratedBotGroupRecord(group, plan, replacements, deps.now())
    await deps.commit(next, group.revision)
    committed = true
    return next
  } catch (error) {
    if (!committed) {
      await rollback()
    }
    throw error
  }
}
