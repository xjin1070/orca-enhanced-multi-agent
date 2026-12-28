import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { appendBotGroupMessage, updateBotGroupMessage } from './bot-group-messages-db'
import { appendTeamEvent, listTeamEvents, teamEventDbMethods } from './team-events-db'
import type { BotGroupMessage } from '../../../../../shared/bots/groups/bot-group'
import { backfillTeamMessageEvents } from './team-events-backfill'

function rig() {
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE TABLE bot_group_messages(sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, group_id TEXT NOT NULL, record TEXT NOT NULL);
    CREATE TABLE bot_group_operations(operation_id TEXT PRIMARY KEY, message_id TEXT NOT NULL);
    CREATE TABLE bot_group_remote_asks(request_id TEXT PRIMARY KEY, message_id TEXT NOT NULL);
    CREATE TABLE bot_group_pending(operation_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, context TEXT NOT NULL);
    CREATE TABLE bot_group_worker_operations(dispatch_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL);`)
  const conn = { db }
  const append = (message: Omit<BotGroupMessage, 'sequence'>) =>
    appendBotGroupMessage.call(conn as never, message)
  const events = () => listTeamEvents.call(conn as never, 'g1')
  return { db, conn, append, events }
}

const ownerMessage = (id = 'm1'): Omit<BotGroupMessage, 'sequence'> =>
  ({
    id: id,
    groupId: 'g1',
    author: { kind: 'owner' },
    text: 'please coordinate',
    createdAt: 100,
    turns: [],
    remoteAsks: []
  }) as never

describe('message shadow projection', () => {
  it('records each posted public message once with stable identity and full visible text', () => {
    const { append, events, db } = rig()
    append(ownerMessage())
    const rows = events() as {
      kind: string
      entityId: string
      actor: { kind: string }
      payload: { text: string }
      sourceKey: string
    }[]
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      kind: 'message.posted',
      entityId: 'm1',
      actor: { kind: 'owner' },
      payload: { text: 'please coordinate' },
      sourceKey: 'message:m1:posted'
    })
    db.close()
  })

  it('projects only the undefined-to-reply transition and keeps it idempotent on subsequent updates', () => {
    const { conn, append, events, db } = rig()
    const stored = append(ownerMessage())
    const withReply = {
      ...stored,
      turns: [
        {
          operationId: 'op-1',
          botId: 'ds',
          botName: 'DS',
          sessionId: 'seat-ds',
          agent: 'dsh',
          reply: 'done: result',
          outcome: 'success',
          durationMs: 12
        }
      ]
    } as never as BotGroupMessage
    updateBotGroupMessage.call(conn as never, withReply)
    updateBotGroupMessage.call(
      conn as never,
      { ...withReply, turns: [{ ...(withReply.turns[0] as object), durationMs: 20 }] } as never
    )
    const rows = events() as { kind: string; operationId: string; payload: { reply: string } }[]
    expect(rows.map((event) => event.kind)).toEqual(['message.posted', 'message.reply_completed'])
    expect(rows[1]).toMatchObject({ operationId: 'op-1', payload: { reply: 'done: result' } })
    db.close()
  })

  it('rolls the message back when its shadow event conflicts, proving they share one transaction', () => {
    const { conn, append, db } = rig()
    teamEventDbMethods.ensureTeamContextTables.call(conn as never)
    appendTeamEvent.call(
      conn as never,
      {
        groupId: 'g1',
        roomId: '',
        kind: 'message.posted',
        actor: { kind: 'owner' },
        payload: { text: 'different' },
        sourceKind: 'message',
        sourceKey: 'message:m1:posted',
        createdAt: 1
      } as never
    )
    expect(() => append(ownerMessage())).toThrow('already recorded with different event content')
    expect(
      (db.prepare('SELECT count(*) AS n FROM bot_group_messages').get() as { n: number }).n
    ).toBe(0)
    expect((db.prepare('SELECT count(*) AS n FROM team_events').get() as { n: number }).n).toBe(1)
    db.close()
  })
})

it('rebuilds legacy message and reply events idempotently without touching malformed rows', () => {
  const { conn, append, events, db } = rig()
  const stored = append(ownerMessage('m-old'))
  updateBotGroupMessage.call(
    conn as never,
    {
      ...stored,
      createdAt: 101,
      turns: [
        {
          operationId: 'op-old',
          botId: 'ds',
          botName: 'DS',
          sessionId: 'seat',
          agent: 'dsh',
          reply: 'old answer',
          outcome: 'success'
        }
      ]
    } as never
  )
  db.prepare('INSERT INTO bot_group_messages(id, group_id, record) VALUES (?, ?, ?)').run(
    'bad',
    'g1',
    '{broken'
  )
  db.exec('DELETE FROM team_events')
  expect((events() as unknown[]).length).toBe(0)
  const first = backfillTeamMessageEvents(conn as never, { groupId: 'g1', now: 999 })
  expect(first).toEqual({ examined: 1, created: 2, skipped: 1 })
  const second = backfillTeamMessageEvents(conn as never, { groupId: 'g1', now: 999 })
  expect(second).toEqual({ examined: 1, created: 0, skipped: 1 })
  const rebuilt = events() as { kind: string; payload: { text?: string; reply?: string } }[]
  expect(rebuilt.map((e) => e.kind)).toEqual(['message.posted', 'message.reply_completed'])
  expect(rebuilt[0]!.payload.text).toBe('please coordinate')
  expect(rebuilt[1]!.payload.reply).toBe('old answer')
  db.close()
})
