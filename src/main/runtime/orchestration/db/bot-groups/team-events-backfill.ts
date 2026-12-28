import type { BotGroupMessage } from '../../../../../shared/bots/groups/bot-group'
import type { TeamEventActor } from '../../../../../shared/bots/team-context-types'
import type { OrchestrationDbConnection } from '../orchestration-db'
import { appendTeamEvent, ensureTeamContextTables } from './team-events-db'

function actorOf(author: BotGroupMessage['author']): TeamEventActor {
  return author?.kind === 'bot'
    ? { kind: 'bot', id: author.id, name: author.name }
    : { kind: 'owner' }
}

/** Rebuild message events from legacy rows. Safe to run repeatedly and alongside live shadow writes. */
export function backfillTeamMessageEvents(
  conn: Pick<OrchestrationDbConnection, 'db'>,
  options: { groupId?: string; now?: number } = {}
): { examined: number; created: number; skipped: number } {
  ensureTeamContextTables.call(conn)
  const rows = (
    options.groupId
      ? conn.db
          .prepare(
            'SELECT id, group_id, record FROM bot_group_messages WHERE group_id = ? ORDER BY sequence'
          )
          .all(options.groupId)
      : conn.db
          .prepare('SELECT id, group_id, record FROM bot_group_messages ORDER BY sequence')
          .all()
  ) as { id: string; group_id: string; record: string }[]
  let examined = 0
  let created = 0
  let skipped = 0
  for (const row of rows) {
    let message: BotGroupMessage
    try {
      message = JSON.parse(row.record) as BotGroupMessage
    } catch {
      skipped += 1
      continue
    }
    if (!message || typeof message !== 'object' || typeof message.text !== 'string') {
      skipped += 1
      continue
    }
    examined += 1
    const messageId = message.id || row.id
    const groupId = message.groupId || row.group_id
    const posted = appendTeamEvent.call(conn, {
      groupId,
      roomId: message.threadId ?? '',
      kind: 'message.posted',
      actor: actorOf(message.author),
      ...(message.turns?.[0] ? { operationId: message.turns[0].operationId } : {}),
      entityKind: 'message',
      entityId: messageId,
      entityRevision: 1,
      payload: {
        messageId,
        author: message.author,
        text: message.text,
        ...(message.images?.length ? { images: message.images } : {}),
        ...(message.threadId ? { threadId: message.threadId } : {}),
        ...(message.rootRequestId ? { rootRequestId: message.rootRequestId } : {}),
        ...(message.rootSequence !== undefined ? { rootSequence: message.rootSequence } : {})
      },
      sourceKind: 'message',
      sourceKey: `message:${messageId}:posted`,
      createdAt: message.createdAt ?? options.now ?? Date.now()
    })
    if (posted.created) created += 1
    for (const turn of message.turns ?? []) {
      if (turn.reply === undefined) continue
      const completed = appendTeamEvent.call(conn, {
        groupId,
        roomId: message.threadId ?? '',
        kind: 'message.reply_completed',
        actor: { kind: 'bot', id: turn.botId, name: turn.botName },
        operationId: turn.operationId,
        entityKind: 'message',
        entityId: messageId,
        entityRevision: 2,
        payload: {
          messageId,
          operationId: turn.operationId,
          botId: turn.botId,
          botName: turn.botName,
          reply: turn.reply,
          ...(turn.outcome !== undefined ? { outcome: turn.outcome } : {}),
          ...(turn.durationMs !== undefined ? { durationMs: turn.durationMs } : {})
        },
        sourceKind: 'turn',
        sourceKey: `turn:${turn.operationId}:completed`,
        createdAt: message.createdAt ?? options.now ?? Date.now()
      })
      if (completed.created) created += 1
    }
  }
  return { examined, created, skipped }
}
