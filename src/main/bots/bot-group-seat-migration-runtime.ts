// Runtime adapter for the controlled legacy-room migration: verifies the pinned backup, allocates
// private seat homes through the real bot controller, and switches the group record under its queue.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import {
  botGroupRoomMembers,
  type BotGroup,
  type BotGroupMember,
  type BotGroupMessage
} from '../../shared/bots/groups/bot-group'
import {
  assertBotGroupSeatMigrationPlanCurrent,
  planBotGroupSeatMigration,
  type BotGroupSeatMigrationPlan,
  type BotGroupSeatReplacement
} from '../../shared/bots/bot-group-seat-migration'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { startBotSession } from './chats/bot-chat-session'
import type { BotGroupRuntime } from './groups/bot-group-runtime'
import {
  verifyMigrationBackupDirectory,
  verifyMigrationBackupForPlan
} from './bot-group-migration-backup'
import {
  migrateBotGroupSeats,
  type MigrateBotGroupSeatsDeps
} from './bot-group-seat-migration-executor'
import { newBotGroupSeatPermissions } from './workspaces/bot-home-permission-sync'
import { removeBotGroupSeatHome } from './workspaces/bot-home-workspace'
import { closeMemberChat } from './chats/bot-mail-chat'
import { withoutBotHandover } from './runs/bot-side-chat-handover'
import {
  forgetPendingBotSeat,
  reservePendingBotSeat,
  settlePendingBotSeats
} from './bot-seat-registry'

/** A seat home as allocated by the bot controller; the seat id is kept beside it. */
export type BotSeatHome = { folder: string; folderWorkspaceId: string }
type SeatUUID = `${string}-${string}-${string}-${string}-${string}`

export type MigrationFaultDrill =
  | 'fail-second-seat-start'
  | 'cas-race-before-commit'
  | 'fail-legacy-close'

/** Test-only knob for disposable profiles. Unset in normal runs, so every drill branch is inert. */
export function migrationFaultDrillActive(name: MigrationFaultDrill): boolean {
  return process.env.ORCA_MIGRATION_FAULT_DRILL === name
}

/** Narrow lifecycle port around native sessions. Production uses `runtimeBotGroupSeatLifecycle`; tests inject faults here. */
export type BotGroupSeatLifecycle = {
  listBots(): readonly Bot[]
  assertEnabled(): void
  createHome(bot: Bot, seatId: SeatUUID): Promise<BotSeatHome>
  startSession(bot: Bot, input: { sessionId: string; home: BotSeatHome }): Promise<void>
  closeSession(member: { botId: string; sessionId: string }): Promise<void>
  removeHome(home: BotSeatHome): Promise<void>
}

/** Closes a session for migration/rollback without moving its open Runs, items or automations into Home Chat. */
export async function closeMigrationSession(
  runtime: BotGroupRuntime['runtime'],
  member: { botId: string; sessionId: string },
  close: (
    runtime: BotGroupRuntime['runtime'],
    member: { botId: string; sessionId: string }
  ) => Promise<void> = closeMemberChat
): Promise<void> {
  await withoutBotHandover(member.botId, () => close(runtime, member))
}

export function runtimeBotGroupSeatLifecycle(
  runtime: BotGroupRuntime['runtime']
): BotGroupSeatLifecycle {
  let starts = 0
  let closeFailureInjected = false
  return {
    listBots: () => runtime.bots.list(),
    assertEnabled: () => runtime.bots.assertEnabled(),
    createHome: (bot, seatId) => runtime.bots.createGroupSeatHome(bot.name, bot.agent, bot, seatId),
    startSession: async (bot, { sessionId, home }) => {
      if (migrationFaultDrillActive('fail-second-seat-start')) {
        starts += 1
        if (starts === 2) {
          throw new Error('FAULT_DRILL: second seat native start failed')
        }
      }
      await startBotSession(runtime, bot, {
        sessionId,
        background: true,
        seatWorktree: `id:${folderWorkspaceKey(home.folderWorkspaceId)}`
      })
    },
    closeSession: async ({ botId, sessionId }) => {
      if (migrationFaultDrillActive('fail-legacy-close') && !closeFailureInjected) {
        closeFailureInjected = true
        throw new Error('FAULT_DRILL: legacy session close failed')
      }
      // Migration never hands legacy room Runs/items/automations to the shared Home Chat. Rollback of a
      // brand-new seat also has nothing to hand over. The suppression flag is read again after close.
      await closeMigrationSession(runtime, { botId, sessionId })
    },
    removeHome: async (home) => {
      await removeBotGroupSeatHome(runtime, home)
    }
  }
}

/** A turn is settled once the room read saved its reply (possibly null), an error, or a revocation. */
export function countUnfinishedGroupTurns(messages: readonly BotGroupMessage[]): number {
  let count = 0
  for (const message of messages) {
    for (const turn of message.turns) {
      if (turn.reply === undefined && turn.error === undefined && !turn.revoked) {
        count += 1
      }
    }
  }
  return count
}

/** Unsettled room turns plus any still-owed native admissions (deduplicated by operation id). */
export function countUnfinishedBotGroupWork(groups: BotGroupRuntime, groupId: string): number {
  const messages = groups.store.messages(groupId, Number.MAX_SAFE_INTEGER)
  let count = countUnfinishedGroupTurns(messages)
  const counted = new Set(
    messages.flatMap((message) =>
      message.turns
        .filter((turn) => turn.reply === undefined && turn.error === undefined && !turn.revoked)
        .map((turn) => turn.operationId)
    )
  )
  for (const { message, turn } of groups.store.pending()) {
    if (message.groupId === groupId && !counted.has(turn.operationId)) {
      counted.add(turn.operationId)
      count += 1
    }
  }
  return count
}

export type RuntimeMigrationPlanInput = {
  groupId: string
  memoryPolicy: 'empty'
  backupPath: string
  now?: number
}

/** Dry-run planning from live state. Only a fully verified backup directory yields a plan. */
export async function planRuntimeBotGroupSeatMigration(
  groups: BotGroupRuntime,
  input: RuntimeMigrationPlanInput
): Promise<BotGroupSeatMigrationPlan> {
  if (input.memoryPolicy !== 'empty') {
    throw new Error('当前受控迁移仅支持 empty（新席位空记忆）；snapshot 记忆复制尚未实现。')
  }
  const group = groups.store.get(input.groupId)
  const pendingTurns = countUnfinishedBotGroupWork(groups, input.groupId)
  const backup = await verifyMigrationBackupDirectory(input.backupPath)
  return planBotGroupSeatMigration({
    group,
    pendingTurns,
    memoryPolicy: input.memoryPolicy,
    backupPath: input.backupPath.trim(),
    backupDigest: backup.digest,
    now: input.now ?? Date.now()
  })
}

function botForMigration(bots: readonly Bot[], botId: string): Bot {
  const bot = bots.find((entry) => entry.id === botId)
  if (!bot) {
    throw new Error(`迁移目标包含不存在的 Bot：${botId}`)
  }
  if (bot.hostId !== 'local') {
    throw new Error(`受控席位迁移只处理本机 Bot：${botId}`)
  }
  return bot
}

/** Concrete dependencies for `migrateBotGroupSeats`; exported so tests can exercise commit/CAS wiring. */
export function createBotGroupSeatMigrationDeps(
  groups: BotGroupRuntime,
  plan: BotGroupSeatMigrationPlan,
  lifecycle: BotGroupSeatLifecycle = runtimeBotGroupSeatLifecycle(groups.runtime)
): MigrateBotGroupSeatsDeps {
  const runtime = groups.runtime
  const permissions = newBotGroupSeatPermissions(runtime)
  const botIdOfLegacySession = (oldSessionId: string): string | undefined =>
    plan.legacyMembers.find((member) => member.sessionId === oldSessionId)?.botId
  const warnCleanup = (step: string, error: unknown) =>
    console.warn(`[bot-groups] seat migration cleanup failed: ${step}`, error)
  return {
    verifyBackup: async () => {
      await verifyMigrationBackupForPlan(plan)
    },
    createSeat: async ({ botId, oldSessionId }) => {
      const bot = botForMigration(lifecycle.listBots(), botId)
      const seatId = randomUUID()
      let home: BotSeatHome | undefined
      let sessionId: string | undefined
      let releasePending: (() => void) | undefined
      try {
        home = await lifecycle.createHome(bot, seatId)
        sessionId = `bot-group-member-${randomUUID()}`
        releasePending = reservePendingBotSeat({ botId, sessionId, seatHome: { seatId, ...home } })
        await lifecycle.startSession(bot, { sessionId, home })
        permissions.record(bot, sessionId)
        return { oldSessionId, newSessionId: sessionId, seatHome: { seatId, ...home } }
      } catch (error) {
        if (sessionId) {
          await lifecycle
            .closeSession({ botId, sessionId })
            .catch((closeError: unknown) => warnCleanup('close partial new seat', closeError))
        }
        releasePending?.()
        if (home) {
          await lifecycle
            .removeHome(home)
            .catch((removeError: unknown) =>
              warnCleanup('remove partial new seat home', removeError)
            )
        }
        throw error
      }
    },
    commit: async (next, previousRevision) => {
      if (migrationFaultDrillActive('cas-race-before-commit')) {
        const current = groups.store.get(next.id)
        groups.store.put({ ...current, revision: current.revision + 1 })
      }
      groups.store.transaction(() => {
        const current = groups.store.get(next.id)
        if (current.revision !== previousRevision) {
          throw new Error('群记录在迁移期间已变化，放弃切换。')
        }
        assertBotGroupSeatMigrationPlanCurrent(current, plan)
        groups.store.put(next)
      })
      settlePendingBotSeats(
        botGroupRoomMembers(next)
          .flat()
          .map((member) => member.sessionId)
      )
      permissions.save()
      groups.changed(next.id)
    },
    closeStartedSeat: async (replacement: BotGroupSeatReplacement) => {
      try {
        const botId = botIdOfLegacySession(replacement.oldSessionId)
        if (botId) {
          await lifecycle.closeSession({ botId, sessionId: replacement.newSessionId })
        }
      } finally {
        forgetPendingBotSeat(replacement.newSessionId)
      }
    },
    removeSeatHome: async (replacement: BotGroupSeatReplacement) => {
      try {
        await lifecycle.removeHome(replacement.seatHome)
      } finally {
        forgetPendingBotSeat(replacement.newSessionId)
      }
    },
    now: () => Date.now()
  }
}

/** Executes one approved plan under the group's serialized queue. Keeps old sessions if nothing was committed. */
export async function migrateBotGroupSeatsInRuntime(
  groups: BotGroupRuntime,
  plan: BotGroupSeatMigrationPlan,
  lifecycle: BotGroupSeatLifecycle = runtimeBotGroupSeatLifecycle(groups.runtime)
): Promise<BotGroup> {
  if (process.env.ORCA_GROUP_SEAT_HOMES !== '1') {
    throw new Error(
      '席位迁移需要进程以 ORCA_GROUP_SEAT_HOMES=1 运行；当前未启用席位路由，拒绝创建半配置席位。'
    )
  }
  if (plan.memoryPolicy !== 'empty') {
    throw new Error('当前受控迁移仅支持 empty（新席位空记忆）；snapshot 记忆复制尚未实现。')
  }
  return runKeyedSerializedOperation(groups.queues, plan.groupId, async () => {
    lifecycle.assertEnabled()
    const group = groups.store.get(plan.groupId)
    if (countUnfinishedBotGroupWork(groups, plan.groupId) > 0) {
      throw new Error('该群仍有未完成回合；请先暂停投递并等待或撤回，再执行迁移。')
    }
    const legacyMembers = botGroupRoomMembers(group).flat()
    const deps = createBotGroupSeatMigrationDeps(groups, plan, lifecycle)
    const next = await migrateBotGroupSeats(group, plan, deps)
    // The DB now points only at the new seats. Old native transcripts stay intact; close their writers.
    await Promise.allSettled(
      legacyMembers.map((member: BotGroupMember) =>
        lifecycle.closeSession({ botId: member.botId, sessionId: member.sessionId })
      )
    ).then((results) => {
      for (const result of results) {
        if (result.status === 'rejected') {
          warnLegacyClose(result.reason)
        }
      }
    })
    return next
  })
}

function warnLegacyClose(error: unknown): void {
  console.warn('[bot-groups] seat migration could not close a legacy member session', error)
}
