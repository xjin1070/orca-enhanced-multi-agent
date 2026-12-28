import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { BotGroup } from '../../shared/bots/groups/bot-group'
import {
  buildMigratedBotGroupRecord,
  planBotGroupSeatMigration,
  type BotGroupSeatReplacement
} from '../../shared/bots/bot-group-seat-migration'
import { runtimeBotGroups } from './groups/bot-group-runtime'
import {
  closeMigrationSession,
  countUnfinishedGroupTurns,
  createBotGroupSeatMigrationDeps,
  migrateBotGroupSeatsInRuntime,
  planRuntimeBotGroupSeatMigration,
  type BotGroupSeatLifecycle
} from './bot-group-seat-migration-runtime'
import { pendingBotSeatCount } from './bot-seat-registry'
import { isBotHandoverSuppressed } from './runs/bot-side-chat-handover'

const tempDirs: string[] = []
afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

function groupRecord(): BotGroup {
  return {
    id: 'g',
    name: '隔离验收',
    hostId: 'local',
    revision: 1,
    folder: 'group-check',
    folderWorkspaceId: 'ws-group',
    createdAt: 1,
    replyMode: { kind: 'all' },
    members: [
      { botId: 'ds', sessionId: 'old-ds' },
      { botId: 'codex', sessionId: 'old-codex' }
    ]
  }
}

function liveGroups(bots: readonly unknown[] = []) {
  const db = new OrchestrationDb(':memory:')
  const runtime = {
    bots: { enabled: () => true, assertEnabled: () => {}, list: () => bots },
    getOrchestrationDb: () => db,
    notifyBotGroupsChanged: () => {}
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the room store and its change notifier are exercised.
  const groups = runtimeBotGroups(runtime as unknown as OrcaRuntimeService)
  return { db, groups }
}

it('counts unresolved turns only, excluding settled null replies, errors and revocations', () => {
  const base = {
    operationId: 'op',
    botId: 'ds',
    botName: 'DS',
    avatar: null,
    agent: 'claude' as const,
    sessionId: 's'
  }
  const messages = [
    {
      turns: [
        { ...base, reply: undefined },
        { ...base, operationId: 'b', reply: null },
        { ...base, operationId: 'c', error: 'stopped' },
        { ...base, operationId: 'd', revoked: true }
      ]
    }
  ]
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the turn fields read by the counter are provided.
  expect(countUnfinishedGroupTurns(messages as never)).toBe(1)
})

it('plans from a live legacy group only with a fully verified backup, and pins its manifest digest', async () => {
  const { db, groups } = liveGroups()
  try {
    groups.store.put(groupRecord())
    const backup = await mkdtemp(join(tmpdir(), 'orca-runtime-plan-'))
    tempDirs.push(backup)
    await mkdir(join(backup, 'databases'))
    const state = Buffer.from('consistent snapshot')
    await writeFile(join(backup, 'databases', 'state.db'), state)
    const manifestText = JSON.stringify([
      {
        Relative: 'databases/state.db',
        Bytes: state.length,
        SHA256: createHash('sha256').update(state).digest('hex').toUpperCase()
      }
    ])
    await writeFile(join(backup, 'manifest.json'), manifestText)
    const plan = await planRuntimeBotGroupSeatMigration(groups, {
      groupId: 'g',
      memoryPolicy: 'empty',
      backupPath: backup,
      now: 42
    })
    expect(plan.backupDigest).toBe(createHash('sha256').update(manifestText).digest('hex'))
    expect(plan).toMatchObject({
      groupId: 'g',
      expectedRevision: 1,
      memoryPolicy: 'empty',
      createdAt: 42
    })
    const operation = {
      operationId: 'op-1',
      botId: 'ds',
      botName: 'DS',
      avatar: null,
      agent: 'claude' as const,
      sessionId: 'old-ds'
    }
    groups.store.append({
      id: 'm1',
      groupId: 'g',
      author: { kind: 'owner' },
      text: 'still running',
      createdAt: 1,
      turns: [operation]
    })
    await expect(
      planRuntimeBotGroupSeatMigration(groups, {
        groupId: 'g',
        memoryPolicy: 'empty',
        backupPath: backup
      })
    ).rejects.toThrow('未完成回合')
  } finally {
    db.close()
  }
})

it('commits a new revision through the runtime store and refuses a stale CAS without overwriting', async () => {
  const { db, groups } = liveGroups()
  try {
    const group = groupRecord()
    groups.store.put(group)
    const plan = planBotGroupSeatMigration({
      group,
      pendingTurns: 0,
      memoryPolicy: 'empty',
      backupPath: 'D:/backup',
      backupDigest: 'a'.repeat(64),
      now: 1
    })
    const replacements: BotGroupSeatReplacement[] = [
      {
        oldSessionId: 'old-ds',
        newSessionId: 'new-ds',
        seatHome: { seatId: 'seat-ds', folder: 'group-seat-ds', folderWorkspaceId: 'ws-ds' }
      },
      {
        oldSessionId: 'old-codex',
        newSessionId: 'new-codex',
        seatHome: {
          seatId: 'seat-codex',
          folder: 'group-seat-codex',
          folderWorkspaceId: 'ws-codex'
        }
      }
    ]
    const next = buildMigratedBotGroupRecord(group, plan, replacements, 20)
    const deps = createBotGroupSeatMigrationDeps(groups, plan)
    await deps.commit(next, group.revision)
    const saved = groups.store.get('g')
    expect(saved.revision).toBe(2)
    expect(saved.members.map((member) => member.sessionId)).toEqual(['new-ds', 'new-codex'])
    expect(saved.members.every((member) => member.seatHome?.seatId)).toBe(true)
    expect(saved.formerSessionIds).toEqual(['old-ds', 'old-codex'])
    // Reset to the legacy revision, then simulate another writer advancing the group first.
    groups.store.put(group)
    groups.store.put({ ...group, revision: 2 })
    await expect(deps.commit(next, 1)).rejects.toThrow('已变化')
    expect(groups.store.get('g').revision).toBe(2)
    expect(groups.store.get('g').members.map((member) => member.sessionId)).toEqual([
      'old-ds',
      'old-codex'
    ])
  } finally {
    db.close()
  }
})
function seatBots() {
  return [
    { id: 'ds', name: 'DS', agent: 'claude', hostId: 'local', permissionMode: 'default' },
    { id: 'codex', name: 'Codex', agent: 'codex', hostId: 'local', permissionMode: 'default' }
  ]
}

async function verifiedBackup() {
  const backup = await mkdtemp(join(tmpdir(), 'orca-runtime-exec-'))
  tempDirs.push(backup)
  await mkdir(join(backup, 'databases'))
  const state = Buffer.from('consistent snapshot for execution')
  await writeFile(join(backup, 'databases', 'state.db'), state)
  await writeFile(
    join(backup, 'manifest.json'),
    JSON.stringify([
      {
        Relative: 'databases/state.db',
        Bytes: state.length,
        SHA256: createHash('sha256').update(state).digest('hex').toUpperCase()
      }
    ])
  )
  return backup
}

function seatLifecycle(
  options: {
    failStart?: 'second'
    failLegacyClose?: boolean
    onStarted?: (count: number) => void
  } = {}
) {
  const bots = seatBots()
  const started: {
    botId: string
    sessionId: string
    home: { folder: string; folderWorkspaceId: string }
  }[] = []
  const closed: { botId: string; sessionId: string }[] = []
  const removed: string[] = []
  const lifecycle: BotGroupSeatLifecycle = {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only identity fields are read by the adapter.
    listBots: () => bots as unknown as Bot[],
    assertEnabled: () => {},
    createHome: async (bot, seatId) => ({
      folder: `group-seat-${seatId.slice(0, 8)}-${bot.name}`,
      folderWorkspaceId: `ws-${seatId}`
    }),
    startSession: async (bot, { sessionId, home }) => {
      if (options.failStart === 'second' && started.length === 1) {
        throw new Error('native start failed')
      }
      started.push({ botId: bot.id, sessionId, home })
      options.onStarted?.(started.length)
    },
    closeSession: async ({ botId, sessionId }) => {
      if (options.failLegacyClose && sessionId === 'old-ds') {
        throw new Error('legacy close failed')
      }
      closed.push({ botId, sessionId })
    },
    removeHome: async (home) => {
      removed.push(home.folderWorkspaceId)
    }
  }
  return { lifecycle, started, closed, removed }
}

async function withSeatFlag<T>(work: () => Promise<T>): Promise<T> {
  const previous = process.env.ORCA_GROUP_SEAT_HOMES
  process.env.ORCA_GROUP_SEAT_HOMES = '1'
  try {
    return await work()
  } finally {
    if (previous === undefined) {
      delete process.env.ORCA_GROUP_SEAT_HOMES
    } else {
      process.env.ORCA_GROUP_SEAT_HOMES = previous
    }
  }
}

it('executes plan→seats→CAS commit and then closes only the legacy sessions', async () => {
  const { db, groups } = liveGroups(seatBots())
  try {
    groups.store.put(groupRecord())
    const plan = await planRuntimeBotGroupSeatMigration(groups, {
      groupId: 'g',
      memoryPolicy: 'empty',
      backupPath: await verifiedBackup()
    })
    const port = seatLifecycle()
    const next = await withSeatFlag(() =>
      migrateBotGroupSeatsInRuntime(groups, plan, port.lifecycle)
    )
    const saved = groups.store.get('g')
    expect(next.revision).toBe(2)
    expect(saved.revision).toBe(2)
    expect(saved.members.map((member) => member.sessionId)).toEqual(
      port.started.map((entry) => entry.sessionId)
    )
    expect(saved.members.every((member) => member.seatHome?.folder.startsWith('group-seat-'))).toBe(
      true
    )
    expect(port.started.map((entry) => entry.botId)).toEqual(['ds', 'codex'])
    expect(port.closed).toEqual([
      { botId: 'ds', sessionId: 'old-ds' },
      { botId: 'codex', sessionId: 'old-codex' }
    ])
    expect(port.removed).toEqual([])
    expect(pendingBotSeatCount()).toBe(0)
  } finally {
    db.close()
  }
})

it('fault: a later native start failure rolls back the started seat, pending reservations and homes', async () => {
  const { db, groups } = liveGroups(seatBots())
  try {
    const group = groupRecord()
    groups.store.put(group)
    const plan = await planRuntimeBotGroupSeatMigration(groups, {
      groupId: 'g',
      memoryPolicy: 'empty',
      backupPath: await verifiedBackup()
    })
    const port = seatLifecycle({ failStart: 'second' })
    await expect(
      withSeatFlag(() => migrateBotGroupSeatsInRuntime(groups, plan, port.lifecycle))
    ).rejects.toThrow('native start failed')
    const saved = groups.store.get('g')
    expect(saved.revision).toBe(1)
    expect(saved.members).toEqual(group.members)
    expect(port.started).toHaveLength(1)
    expect(port.closed).toContainEqual({ botId: 'ds', sessionId: port.started[0]!.sessionId })
    expect(
      port.closed.some((entry) => entry.sessionId === 'old-ds' || entry.sessionId === 'old-codex')
    ).toBe(false)
    expect(port.closed).toHaveLength(2)
    expect(new Set(port.removed).size).toBe(2)
    expect(pendingBotSeatCount()).toBe(0)
  } finally {
    db.close()
  }
})

it('fault: a concurrent writer winning before commit rolls back every new seat and leaves the writer record intact', async () => {
  const { db, groups } = liveGroups(seatBots())
  try {
    const group = groupRecord()
    groups.store.put(group)
    const plan = await planRuntimeBotGroupSeatMigration(groups, {
      groupId: 'g',
      memoryPolicy: 'empty',
      backupPath: await verifiedBackup()
    })
    const port = seatLifecycle({
      onStarted: (count) => {
        if (count === 2) {
          groups.store.put({ ...group, revision: 2 })
        }
      }
    })
    await expect(
      withSeatFlag(() => migrateBotGroupSeatsInRuntime(groups, plan, port.lifecycle))
    ).rejects.toThrow('已变化')
    const saved = groups.store.get('g')
    expect(saved.revision).toBe(2)
    expect(saved.members.map((member) => member.sessionId)).toEqual(['old-ds', 'old-codex'])
    expect(saved.members.every((member) => member.seatHome === undefined)).toBe(true)
    expect(port.started).toHaveLength(2)
    expect(new Set(port.closed.map((entry) => entry.sessionId))).toEqual(
      new Set(port.started.map((entry) => entry.sessionId))
    )
    expect(
      port.closed.some((entry) => entry.sessionId === 'old-ds' || entry.sessionId === 'old-codex')
    ).toBe(false)
    expect(new Set(port.removed).size).toBe(2)
    expect(pendingBotSeatCount()).toBe(0)
  } finally {
    db.close()
  }
})

it('keeps the committed migration when a legacy session refuses to close and reports the failure', async () => {
  const { db, groups } = liveGroups(seatBots())
  try {
    groups.store.put(groupRecord())
    const plan = await planRuntimeBotGroupSeatMigration(groups, {
      groupId: 'g',
      memoryPolicy: 'empty',
      backupPath: await verifiedBackup()
    })
    const port = seatLifecycle({ failLegacyClose: true })
    const next = await withSeatFlag(() =>
      migrateBotGroupSeatsInRuntime(groups, plan, port.lifecycle)
    )
    expect(next.revision).toBe(2)
    expect(groups.store.get('g').revision).toBe(2)
    // old-ds rejects and is only logged; old-codex still gets its close attempt.
    expect(port.closed.map((entry) => entry.sessionId)).toEqual(['old-codex'])
    expect(port.removed).toEqual([])
  } finally {
    db.close()
  }
})

it('suppresses bot handover for the entire migration session close and restores the previous flag state', async () => {
  const seen: boolean[] = []
  const fakeRuntime = {} as never
  await closeMigrationSession(
    fakeRuntime,
    { botId: 'ds', sessionId: 'old-ds' },
    async (_runtime, member) => {
      seen.push(isBotHandoverSuppressed(member.botId))
      expect(member).toEqual({ botId: 'ds', sessionId: 'old-ds' })
      expect(isBotHandoverSuppressed('codex')).toBe(false)
    }
  )
  expect(seen).toEqual([true])
  expect(isBotHandoverSuppressed('ds')).toBe(false)
})
