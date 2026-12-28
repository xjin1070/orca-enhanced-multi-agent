import { expect, it, vi } from 'vitest'
import type { BotGroup } from '../../shared/bots/groups/bot-group'
import { planBotGroupSeatMigration } from '../../shared/bots/bot-group-seat-migration'
import {
  migrateBotGroupSeats,
  type MigrateBotGroupSeatsDeps
} from './bot-group-seat-migration-executor'

const group = {
  id: 'g',
  name: '隔离验收',
  revision: 1,
  folder: 'group',
  folderWorkspaceId: 'ws',
  createdAt: 1,
  members: [
    { botId: 'ds', sessionId: 'old-ds' },
    { botId: 'codex', sessionId: 'old-codex' }
  ],
  threads: []
} as unknown as BotGroup
const plan = planBotGroupSeatMigration({
  group,
  pendingTurns: 0,
  memoryPolicy: 'empty',
  backupPath: 'D:/backup',
  backupDigest: 'a'.repeat(64),
  now: 1
})
const replacement = (oldSessionId: string, n: string) => ({
  oldSessionId,
  newSessionId: `new-${n}`,
  seatHome: { seatId: `seat-${n}`, folder: `group-seat-${n}`, folderWorkspaceId: `ws-${n}` }
})
function rig(over: Partial<MigrateBotGroupSeatsDeps> = {}) {
  return {
    verifyBackup: vi.fn(async () => {}),
    createSeat: vi.fn(async ({ oldSessionId }: { oldSessionId: string }) =>
      replacement(oldSessionId, oldSessionId.includes('ds') ? 'ds' : 'cx')
    ),
    commit: vi.fn(async () => {}),
    closeStartedSeat: vi.fn(async () => {}),
    removeSeatHome: vi.fn(async () => {}),
    now: () => 20,
    ...over
  }
}
it('commits a new revision only after all seats start and never cleans up committed seats', async () => {
  const d = rig()
  const next = await migrateBotGroupSeats(group, plan, d)
  expect(next.revision).toBe(2)
  expect(next.formerSessionIds).toEqual(['old-ds', 'old-codex'])
  expect(d.createSeat).toHaveBeenCalledTimes(2)
  expect(d.commit).toHaveBeenCalledOnce()
  expect(d.closeStartedSeat).not.toHaveBeenCalled()
  expect(d.removeSeatHome).not.toHaveBeenCalled()
  expect(group.revision).toBe(1)
})
it('rolls back already-created seats when a later seat fails before commit', async () => {
  let n = 0
  const d = rig({
    createSeat: vi.fn(async ({ oldSessionId }: { oldSessionId: string }) => {
      if (++n === 2) {
        throw new Error('second failed')
      }
      return replacement(oldSessionId, 'ds')
    })
  })
  await expect(migrateBotGroupSeats(group, plan, d)).rejects.toThrow('second failed')
  expect(d.commit).not.toHaveBeenCalled()
  expect(d.closeStartedSeat).toHaveBeenCalledTimes(1)
  expect(d.removeSeatHome).toHaveBeenCalledTimes(1)
  expect(group.revision).toBe(1)
})
it('rolls back all new seats when durable CAS commit fails', async () => {
  const d = rig({
    commit: vi.fn(async () => {
      throw new Error('cas lost')
    })
  })
  await expect(migrateBotGroupSeats(group, plan, d)).rejects.toThrow('cas lost')
  expect(d.closeStartedSeat).toHaveBeenCalledTimes(2)
  expect(d.removeSeatHome).toHaveBeenCalledTimes(2)
  expect(group.revision).toBe(1)
})
it('rejects a foreign plan, a snapshot policy, and invalid backup binding before allocating seats', async () => {
  for (const bad of [
    { ...plan, groupId: 'another-group' },
    { ...plan, memoryPolicy: 'snapshot' as const },
    { ...plan, backupDigest: 'not-a-digest' }
  ]) {
    const d = rig()
    await expect(migrateBotGroupSeats(group, bad, d)).rejects.toThrow()
    expect(d.verifyBackup).not.toHaveBeenCalled()
    expect(d.createSeat).not.toHaveBeenCalled()
    expect(d.commit).not.toHaveBeenCalled()
  }
})
it('does not allocate any seat when backup verification fails', async () => {
  const d = rig({
    verifyBackup: vi.fn(async () => {
      throw new Error('digest mismatch')
    })
  })
  await expect(migrateBotGroupSeats(group, plan, d)).rejects.toThrow('digest')
  expect(d.createSeat).not.toHaveBeenCalled()
  expect(d.commit).not.toHaveBeenCalled()
})
