import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { botGroupStoreConnection } from './bot-group-store-db'

const TEAM_TABLES = [
  'team_events',
  'team_member_cursors',
  'team_member_batches',
  'team_context_summaries',
  'team_context_room_modes',
  'team_context_seat_modes'
] as const

type Store = ReturnType<typeof botGroupStoreConnection>

function countFor(db: DatabaseSync, table: (typeof TEAM_TABLES)[number], groupId: string): number {
  return (
    db.prepare(`SELECT count(*) AS n FROM ${table} WHERE group_id = ?`).get(groupId) as {
      n: number
    }
  ).n
}

function ensureModeTables(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_context_room_modes (group_id TEXT NOT NULL, room_id TEXT NOT NULL DEFAULT '', legacy_origin INTEGER NOT NULL DEFAULT 0 CHECK(legacy_origin IN (0,1)), v1_initialized INTEGER NOT NULL DEFAULT 0 CHECK(v1_initialized IN (0,1)), PRIMARY KEY (group_id, room_id));
    CREATE TABLE IF NOT EXISTS team_context_seat_modes (group_id TEXT NOT NULL, member_id TEXT NOT NULL, last_mode TEXT NOT NULL CHECK(last_mode IN ('v0','v1')), baseline_source TEXT NOT NULL CHECK(baseline_source IN ('fresh-zero','new-seat','legacy-migration','adopted')), resume_seq INTEGER CHECK(resume_seq IS NULL OR resume_seq >= 0), PRIMARY KEY (group_id, member_id));`)
}

function seedTeamState(db: DatabaseSync, store: Store, groupId: string): void {
  const memberId = `${groupId}-seat`
  store.ensureTeamMemberCursor({
    groupId,
    memberId,
    botId: 'ds',
    roomId: '',
    migrationBaselineSeq: 0,
    now: 100
  })
  store.appendTeamEvent({
    groupId,
    roomId: null,
    kind: 'task.updated',
    actor: { kind: 'system', name: 'task-pool' },
    entityKind: 'task',
    entityId: `task-${groupId}`,
    entityRevision: 1,
    payload: { taskId: `task-${groupId}`, groupId },
    sourceKind: 'task',
    sourceKey: `task:${groupId}:rev:1`,
    createdAt: 100
  })
  store.freezeTeamMemberBatch({
    operationId: `op-${groupId}`,
    groupId,
    memberId,
    fromSeq: 1,
    throughSeq: 1,
    summaryThroughSeq: 0,
    contextText: 'frozen context',
    now: 100
  })
  store.appendTeamContextSummary({
    groupId,
    memberId,
    fromSeq: 1,
    throughSeq: 1,
    revision: 1,
    coveredCount: 1,
    summary: 'summary text',
    generator: 'test',
    createdAt: 100
  })
  ensureModeTables(db)
  db.prepare(
    'INSERT INTO team_context_room_modes(group_id, room_id, legacy_origin, v1_initialized) VALUES (?, ?, ?, ?)'
  ).run(groupId, '', 1, 1)
  db.prepare(
    'INSERT INTO team_context_seat_modes(group_id, member_id, last_mode, baseline_source, resume_seq) VALUES (?, ?, ?, ?, ?)'
  ).run(groupId, memberId, 'v1', 'legacy-migration', 1)
}

function createStore(): { db: DatabaseSync; store: Store } {
  const db = new DatabaseSync(':memory:')
  const store = botGroupStoreConnection(db as never)
  store.ensureBotGroupTables()
  return { db, store }
}

describe('deleteBotGroup team state cleanup', () => {
  it('removes all six team tables for the deleted group only and stays repeatable', () => {
    const { db, store } = createStore()
    for (const groupId of ['g1', 'g2']) {
      db.prepare('INSERT INTO bot_groups(id, record) VALUES (?, ?)').run(groupId, '{}')
      seedTeamState(db, store, groupId)
    }
    for (const table of TEAM_TABLES) {
      expect(countFor(db, table, 'g1')).toBe(1)
      expect(countFor(db, table, 'g2')).toBe(1)
    }
    store.deleteBotGroup('g1')
    for (const table of TEAM_TABLES) {
      expect(countFor(db, table, 'g1')).toBe(0)
      expect(countFor(db, table, 'g2')).toBe(1)
    }
    expect(store.getTeamMemberCursor('g1', 'g1-seat')).toBeNull()
    expect(store.getTeamMemberBatch('op-g1')).toBeNull()
    expect(store.getTeamMemberBatch('op-g2')).not.toBeNull()
    expect(store.getTeamMemberCursor('g2', 'g2-seat')).not.toBeNull()
    expect(
      (db.prepare("SELECT count(*) AS n FROM bot_groups WHERE id = 'g1'").get() as { n: number }).n
    ).toBe(0)
    expect(() => store.deleteBotGroup('g1')).not.toThrow()
    for (const table of TEAM_TABLES) expect(countFor(db, table, 'g2')).toBe(1)
    db.close()
  })

  it('tolerates team tables that were never created, including a schema with only one team table', () => {
    const { db, store } = createStore()
    expect(() => store.deleteBotGroup('no-team-state')).not.toThrow()
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'team_*'").all()
    ).toEqual([])
    db.exec(
      'CREATE TABLE team_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, group_id TEXT NOT NULL)'
    )
    db.prepare('INSERT INTO team_events(group_id) VALUES (?)').run('partial')
    db.prepare('INSERT INTO team_events(group_id) VALUES (?)').run('other')
    expect(() => store.deleteBotGroup('partial')).not.toThrow()
    expect(db.prepare('SELECT group_id FROM team_events').all()).toEqual([{ group_id: 'other' }])
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('team_member_cursors', 'team_member_batches', 'team_context_summaries', 'team_context_room_modes', 'team_context_seat_modes')"
        )
        .all()
    ).toEqual([])
    // Only the room-mode table exists: the missing seat-mode table is tolerated and the other group's row survives.
    db.exec(
      "CREATE TABLE team_context_room_modes (group_id TEXT NOT NULL, room_id TEXT NOT NULL DEFAULT '', legacy_origin INTEGER NOT NULL DEFAULT 0, v1_initialized INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (group_id, room_id))"
    )
    db.prepare('INSERT INTO team_context_room_modes(group_id, room_id) VALUES (?, ?)').run(
      'modes-only',
      ''
    )
    db.prepare('INSERT INTO team_context_room_modes(group_id, room_id) VALUES (?, ?)').run(
      'other-modes',
      ''
    )
    expect(() => store.deleteBotGroup('modes-only')).not.toThrow()
    expect(db.prepare('SELECT group_id FROM team_context_room_modes').all()).toEqual([
      { group_id: 'other-modes' }
    ])
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'team_context_seat_modes'"
        )
        .all()
    ).toEqual([])
    db.close()
  })

  it('rolls back team cleanup together with the rest of the group when the transaction fails', () => {
    const { db, store } = createStore()
    db.prepare('INSERT INTO bot_groups(id, record) VALUES (?, ?)').run('g1', '{}')
    db.prepare('INSERT INTO bot_group_messages(id, group_id, record) VALUES (?, ?, ?)').run(
      'm1',
      'g1',
      '{}'
    )
    seedTeamState(db, store, 'g1')
    db.exec(
      "CREATE TRIGGER block_team_event_delete BEFORE DELETE ON team_events BEGIN SELECT RAISE(ABORT, 'blocked'); END;"
    )
    expect(() => store.deleteBotGroup('g1')).toThrow('blocked')
    for (const table of TEAM_TABLES) expect(countFor(db, table, 'g1')).toBe(1)
    expect((db.prepare('SELECT count(*) AS n FROM bot_groups').get() as { n: number }).n).toBe(1)
    expect(
      (db.prepare('SELECT count(*) AS n FROM bot_group_messages').get() as { n: number }).n
    ).toBe(1)
    db.exec('DROP TRIGGER block_team_event_delete')
    store.deleteBotGroup('g1')
    for (const table of TEAM_TABLES) expect(countFor(db, table, 'g1')).toBe(0)
    expect((db.prepare('SELECT count(*) AS n FROM bot_groups').get() as { n: number }).n).toBe(0)
    expect(
      (db.prepare('SELECT count(*) AS n FROM bot_group_messages').get() as { n: number }).n
    ).toBe(0)
    db.close()
  })
})
