import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import type { OrchestrationDbConnection } from '../orchestration-db'
import { ensureBotGroupReplyTables } from './bot-group-posted-replies-db'
import {
  ensureBotGroupReplyIntents,
  listBotGroupReplyIntents,
  reserveBotGroupReplyIntent
} from './bot-group-reply-intents-db'

const open = new Set<DatabaseSync>()

afterEach(() => {
  for (const db of open) db.close()
  open.clear()
})

type Turn = {
  operationId: string
  botId: string
  botName: string
  agent: string
  sessionId: string
  mailbox?: boolean
  reply?: string | null
  error?: string
  revoked?: boolean
}

function record(turn: Partial<Turn> = {}, mailFollowUp = false, withTurns = true): string {
  return JSON.stringify({
    id: 'mail:ignored',
    groupId: 'g1',
    author: { kind: 'bot', id: 'ds', name: 'DS' },
    text: 'mail line',
    createdAt: 1,
    ...(mailFollowUp ? { mailFollowUp: true } : {}),
    ...(withTurns
      ? {
          turns: [
            {
              operationId: 'op-default',
              botId: 'ds',
              botName: 'DS',
              agent: 'dsh',
              sessionId: 'seat-a',
              mailbox: true,
              ...turn
            }
          ]
        }
      : {})
  })
}

function rig() {
  const db = new DatabaseSync(':memory:')
  open.add(db)
  db.exec(`
    CREATE TABLE bot_groups (id TEXT PRIMARY KEY, record TEXT NOT NULL);
    CREATE TABLE bot_group_messages (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      group_id TEXT NOT NULL,
      record TEXT NOT NULL
    );
    CREATE TABLE bot_group_operations (operation_id TEXT PRIMARY KEY, message_id TEXT NOT NULL);`)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the reply tables only call prepare/exec on this connection.
  const conn = { db } as unknown as OrchestrationDbConnection
  ensureBotGroupReplyTables(conn)
  ensureBotGroupReplyIntents(conn)
  return { db, conn }
}

function put(
  db: DatabaseSync,
  id: string,
  turn: Partial<Turn> = {},
  options: { mailFollowUp?: boolean; operationId?: string } = {}
): void {
  const operationId = options.operationId ?? turn.operationId ?? 'op-default'
  db.prepare('INSERT INTO bot_group_messages(id, group_id, record) VALUES (?, ?, ?)').run(
    id,
    'g1',
    record({ operationId, ...turn }, options.mailFollowUp)
  )
  db.prepare(
    'INSERT OR REPLACE INTO bot_group_operations(operation_id, message_id) VALUES (?, ?)'
  ).run(operationId, id)
}

function update(db: DatabaseSync, id: string, next: string, operationId: string): void {
  db.prepare('UPDATE bot_group_messages SET record = ? WHERE id = ?').run(next, id)
  db.prepare(
    'INSERT OR REPLACE INTO bot_group_operations(operation_id, message_id) VALUES (?, ?)'
  ).run(operationId, id)
}

function wakeRows(
  db: DatabaseSync
): { wake_rowid: number; message_id: string; session_id: string }[] {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: selects exactly these wake columns under stable aliases.
  return db
    .prepare(
      'SELECT rowid AS wake_rowid, message_id, session_id FROM bot_group_mail_reply_wakes ORDER BY wake_rowid'
    )
    .all() as { wake_rowid: number; message_id: string; session_id: string }[]
}

const wakeIds = (db: DatabaseSync) => wakeRows(db).map((row) => row.message_id)
const pending = (conn: OrchestrationDbConnection, afterOrder = 0) =>
  listBotGroupReplyIntents.call(conn, afterOrder, true)

describe('mailbox recovery wake coverage', () => {
  it('registers an unsettled non-follow-up mailbox line and exposes a resumable candidate', () => {
    const { db, conn } = rig()
    put(db, 'mail:seat-a:peer-1', { operationId: 'op-question', mailbox: true })
    expect(wakeRows(db)).toEqual([
      { wake_rowid: 1, message_id: 'mail:seat-a:peer-1', session_id: 'seat-a' }
    ])
    const candidates = pending(conn)
    expect(candidates).toEqual([
      {
        sessionId: 'seat-a',
        turnId: 'wake:op-question',
        groupId: 'g1',
        threadId: undefined,
        after: 1,
        reply: 1,
        endedAt: 0
      }
    ])
    const stored = reserveBotGroupReplyIntent.call(conn, { ...candidates[0]!, reply: 1001 })
    expect(stored).toMatchObject({
      sessionId: 'seat-a',
      turnId: 'wake:op-question',
      endedAt: 0,
      reply: 1001
    })
    expect(listBotGroupReplyIntents.call(conn, 0)).toMatchObject([
      { sessionId: 'seat-a', turnId: 'wake:op-question', reply: 1001, endedAt: 0 }
    ])
    // The durable intent suppresses rediscovery of the same operation's wake.
    expect(pending(conn)).toEqual([])
  })

  it('covers follow-up mailboxes too, keeps their wake row on retarget, and adds newly eligible updates', () => {
    const { db, conn } = rig()
    put(db, 'mail:seat-a:follow-up', { operationId: 'op-follow' }, { mailFollowUp: true })
    const original = wakeRows(db)[0]!
    expect(original.message_id).toBe('mail:seat-a:follow-up')
    // Retarget changes only the operation in the record; the existing valid wake row stays in place.
    update(
      db,
      'mail:seat-a:follow-up',
      record({ operationId: 'op-follow-retarget', mailbox: true }, true),
      'op-follow-retarget'
    )
    expect(wakeRows(db)).toEqual([original])
    expect(pending(conn)).toMatchObject([{ turnId: 'wake:op-follow-retarget', endedAt: 0 }])

    // A replay may add mailFollowUp after the row first existed; eligibility starts with mailbox=true.
    put(db, 'mail:seat-a:was-not-mailbox', { operationId: 'op-later', mailbox: false })
    expect(wakeIds(db)).not.toContain('mail:seat-a:was-not-mailbox')
    update(
      db,
      'mail:seat-a:was-not-mailbox',
      record({ operationId: 'op-later', mailbox: true }),
      'op-later'
    )
    expect(wakeIds(db)).toContain('mail:seat-a:was-not-mailbox')
    update(
      db,
      'mail:seat-a:was-not-mailbox',
      record({ operationId: 'op-later', mailbox: true }, true),
      'op-later'
    )
    expect(wakeIds(db)).toContain('mail:seat-a:was-not-mailbox')
    expect(pending(conn).map((candidate) => candidate.turnId)).toEqual([
      'wake:op-follow-retarget',
      'wake:op-later'
    ])
  })

  it('never registers ordinary room posts or mail lines without a mailbox turn', () => {
    const { db } = rig()
    put(db, 'ordinary-post', { operationId: 'op-post', mailbox: true })
    put(db, 'mail:seat-a:no-turn-marker', { operationId: 'op-other', mailbox: false })
    db.prepare('INSERT INTO bot_group_messages(id, group_id, record) VALUES (?, ?, ?)').run(
      'mail:seat-a:no-turn',
      'g1',
      record({}, false, false)
    )
    expect(wakeIds(db)).toEqual([])
    update(
      db,
      'mail:seat-a:no-turn-marker',
      record({ operationId: 'op-other', mailbox: false }, true),
      'op-other'
    )
    expect(wakeIds(db)).toEqual([])
  })

  const settledCases: [string, Partial<Turn>][] = [
    ['successful reply', { reply: 'done' }],
    ['empty reply', { reply: null }],
    ['turn error', { error: 'failed' }],
    ['revoked turn', { revoked: true }]
  ]
  it.each(settledCases)('removes a wake on %s and refuses it as a candidate', (_label, settled) => {
    const { db, conn } = rig()
    put(db, 'mail:seat-a:settle', { operationId: 'op-settle', mailbox: true })
    expect(wakeIds(db)).toEqual(['mail:seat-a:settle'])
    update(
      db,
      'mail:seat-a:settle',
      record({ operationId: 'op-settle', mailbox: true, ...settled }),
      'op-settle'
    )
    expect(wakeIds(db)).toEqual([])
    expect(pending(conn)).toEqual([])
    // A stale row that survived an older trigger cannot produce a recovery candidate either.
    db.prepare('INSERT INTO bot_group_mail_reply_wakes(message_id, session_id) VALUES (?, ?)').run(
      'mail:seat-a:settle',
      'seat-a'
    )
    expect(pending(conn)).toEqual([])
  })

  it('does not expose a wake for an ineligible row even if a legacy row remains', () => {
    const { db, conn } = rig()
    put(db, 'mail:seat-a:ineligible', { operationId: 'op-ineligible', mailbox: false })
    db.prepare('INSERT INTO bot_group_mail_reply_wakes(message_id, session_id) VALUES (?, ?)').run(
      'mail:seat-a:ineligible',
      'seat-a'
    )
    expect(pending(conn)).toEqual([])
  })

  it('replaces old trigger definitions, backfills missing non-follow-up rows, and reconciles idempotently', () => {
    const { db, conn } = rig()
    db.exec(`
      DROP TRIGGER bot_group_messages_insert_mail_reply_wake;
      DROP TRIGGER bot_group_messages_update_mail_reply_wake;
      CREATE TRIGGER bot_group_messages_insert_mail_reply_wake AFTER INSERT ON bot_group_messages
        WHEN substr(NEW.id, 1, 5) = 'mail:' AND json_extract(NEW.record, '$.mailFollowUp') IS 1
        BEGIN INSERT OR IGNORE INTO bot_group_mail_reply_wakes(message_id, session_id)
          VALUES (NEW.id, json_extract(NEW.record, '$.turns[0].sessionId')); END;`)
    put(
      db,
      'mail:seat-a:old-follow-up',
      { operationId: 'op-old', mailbox: true },
      { mailFollowUp: true }
    )
    put(db, 'mail:seat-a:legacy-nonfollowup', { operationId: 'op-legacy', mailbox: true })
    const oldRow = wakeRows(db)[0]!
    expect(wakeIds(db)).toEqual(['mail:seat-a:old-follow-up'])
    db.prepare('INSERT INTO bot_group_mail_reply_wakes(message_id, session_id) VALUES (?, ?)').run(
      'missing-row',
      'seat-a'
    )

    ensureBotGroupReplyTables(conn)
    expect(wakeRows(db)).toEqual([
      oldRow,
      {
        wake_rowid: expect.any(Number),
        message_id: 'mail:seat-a:legacy-nonfollowup',
        session_id: 'seat-a'
      }
    ])
    expect(pending(conn).map((candidate) => candidate.turnId)).toEqual([
      'wake:op-old',
      'wake:op-legacy'
    ])
    const once = wakeRows(db)
    ensureBotGroupReplyTables(conn)
    expect(wakeRows(db)).toEqual(once)

    // The upgraded insert trigger covers new non-follow-up lines without waiting for another reopen.
    put(db, 'mail:seat-a:after-upgrade', { operationId: 'op-after', mailbox: true })
    expect(wakeIds(db)).toContain('mail:seat-a:after-upgrade')
  })
})
