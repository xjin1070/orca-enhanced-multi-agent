import { expect, it } from 'vitest'
import type { BotGroup } from './groups/bot-group'
import {
  assertBotGroupSeatMigrationPlanCurrent,
  buildMigratedBotGroupRecord,
  planBotGroupSeatMigration
} from './bot-group-seat-migration'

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
const digest = 'a'.repeat(64)
it('plans empty-memory migration only with no pending turns and a concrete backup digest', () => {
  const plan = planBotGroupSeatMigration({
    group,
    pendingTurns: 0,
    memoryPolicy: 'empty',
    backupPath: 'D:/backups/x',
    backupDigest: digest,
    now: 10
  })
  expect(plan).toMatchObject({
    groupId: 'g',
    expectedRevision: 1,
    memoryPolicy: 'empty',
    backupDigest: digest
  })
  expect(plan.legacyMembers).toHaveLength(2)
  expect(() =>
    planBotGroupSeatMigration({
      group,
      pendingTurns: 1,
      memoryPolicy: 'empty',
      backupPath: 'D:/backups/x',
      backupDigest: digest,
      now: 10
    })
  ).toThrow('未完成回合')
  expect(() =>
    planBotGroupSeatMigration({
      group,
      pendingTurns: 0,
      memoryPolicy: 'empty',
      backupPath: '',
      backupDigest: digest,
      now: 10
    })
  ).toThrow('备份路径')
  expect(() =>
    planBotGroupSeatMigration({
      group,
      pendingTurns: 0,
      memoryPolicy: 'empty',
      backupPath: 'D:/backups/x',
      backupDigest: 'bad',
      now: 10
    })
  ).toThrow('SHA-256')
  assertBotGroupSeatMigrationPlanCurrent(group, plan)
  expect(() => assertBotGroupSeatMigrationPlanCurrent({ ...group, revision: 2 }, plan)).toThrow(
    '已变化'
  )
  expect(() =>
    assertBotGroupSeatMigrationPlanCurrent(
      {
        ...group,
        members: [
          {
            ...group.members[0],
            seatHome: { seatId: 's', folder: 'group-seat-s', folderWorkspaceId: 'w' }
          }
        ]
      } as BotGroup,
      plan
    )
  ).toThrow('成员或会话')
})

it('builds one atomic next revision preserving old session ids while rejecting incomplete or duplicate assignments', () => {
  const plan = planBotGroupSeatMigration({
    group,
    pendingTurns: 0,
    memoryPolicy: 'empty',
    backupPath: 'D:/backups/x',
    backupDigest: digest,
    now: 10
  })
  const rep = (oldSessionId: string, n: string) => ({
    oldSessionId,
    newSessionId: 'new-' + n,
    seatHome: { seatId: 'seat-' + n, folder: 'group-seat-' + n, folderWorkspaceId: 'ws-' + n }
  })
  const replacements = [rep('old-ds', 'ds'), rep('old-codex', 'cx')]
  const next = buildMigratedBotGroupRecord(group, plan, replacements, 20)
  expect(next.revision).toBe(2)
  expect(next.members.map((m) => m.sessionId)).toEqual(['new-ds', 'new-cx'])
  expect(next.members.every((m) => m.seatHome?.folder.startsWith('group-seat-'))).toBe(true)
  expect(next.formerSessionIds).toEqual(['old-ds', 'old-codex'])
  expect(group.members.map((m) => m.sessionId)).toEqual(['old-ds', 'old-codex'])
  expect(() => buildMigratedBotGroupRecord(group, plan, [replacements[0]!], 20)).toThrow('每个')
  expect(() =>
    buildMigratedBotGroupRecord(
      group,
      plan,
      [replacements[0]!, { ...replacements[1]!, newSessionId: 'new-ds' }],
      20
    )
  ).toThrow('重复')
  expect(() =>
    buildMigratedBotGroupRecord(
      group,
      plan,
      [replacements[0]!, rep('old-codex', 'cx'), { ...replacements[1]!, oldSessionId: 'extra' }],
      20
    )
  ).toThrow()
})
