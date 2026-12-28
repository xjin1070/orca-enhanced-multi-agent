import type Database from '../../../../sqlite/sync-database'
import { BotGroupMessageSchema } from '../../../../../shared/bots/groups/bot-group-schema'
import { lazyZodSchema } from '../../../../../shared/schema/lazy-zod-schema'
import type { BotGroupMessage, BotGroupTurn } from '../../../../../shared/bots/groups/bot-group'
import { appendTeamEvent } from './team-events-db'
import type { TeamEventActor } from '../../../../../shared/bots/team-context-types'
import { BotGroupMailStore, type UnreadBotGroupRoomMailRow } from './bot-group-peer-mail-db'
import type { MessageRow } from '../orchestration-records'

export type { UnreadBotGroupRoomMailRow } from './bot-group-peer-mail-db'

const MessageRecordSchema = lazyZodSchema(() => BotGroupMessageSchema.omit({ sequence: true }))
export type PendingGroupTurn = { message: BotGroupMessage; turn: BotGroupTurn }

export function runBotGroupTransaction(db: Database.Database, work: () => void): void {
  db.exec('SAVEPOINT bot_group_write')
  try {
    work()
    db.exec('RELEASE bot_group_write')
  } catch (error) {
    db.exec('ROLLBACK TO bot_group_write')
    db.exec('RELEASE bot_group_write')
    throw error
  }
}

function messageEventActor(author: BotGroupMessage['author']): TeamEventActor {
  return author.kind === 'bot'
    ? { kind: 'bot', id: author.id, name: author.name }
    : { kind: 'owner' }
}

export class BotGroupMessageStore {
  constructor(private readonly db: Database.Database) {}

  private messageRowFromDb(row: Record<string, unknown>): BotGroupMessage {
    const message = MessageRecordSchema.parse(JSON.parse(String(row.record)))
    const workers = this.db.prepare(
      'SELECT dispatch_id FROM bot_group_worker_operations WHERE operation_id = ? ORDER BY rowid'
    )
    return {
      ...message,
      sequence: Number(row.sequence),
      turns: message.turns.map(({ workerDispatchIds: _stored, ...turn }) => {
        const dispatchIds = workers
          .all(turn.operationId)
          .map((worker) => String(worker.dispatch_id))
        return dispatchIds.length > 0 ? { ...turn, workerDispatchIds: dispatchIds } : turn
      })
    }
  }

  private linkOperation(operationId: string, messageId: string): void {
    this.db
      .prepare('INSERT INTO bot_group_operations(operation_id, message_id) VALUES (?, ?)')
      .run(operationId, messageId)
  }

  listBotGroupMessages(
    groupId: string,
    limit = 40,
    beforeSequence = Number.MAX_SAFE_INTEGER
  ): BotGroupMessage[] {
    return this.db
      .prepare(
        'SELECT sequence, record FROM bot_group_messages WHERE group_id = ? AND sequence < ? ORDER BY sequence DESC LIMIT ?'
      )
      .all(groupId, beforeSequence, limit)
      .toReversed()
      .map((row) => this.messageRowFromDb(row))
  }

  listBotGroupRoomMessages(
    groupId: string,
    threadId: string | undefined,
    limit = 40,
    beforeSequence = Number.MAX_SAFE_INTEGER
  ): BotGroupMessage[] {
    return this.db
      .prepare(
        `SELECT sequence, record FROM bot_group_messages WHERE group_id = ? AND sequence < ?
         AND coalesce(json_extract(record, '$.threadId'), '') = ? ORDER BY sequence DESC LIMIT ?`
      )
      .all(groupId, beforeSequence, threadId ?? '', limit)
      .toReversed()
      .map((row) => this.messageRowFromDb(row))
  }

  getBotGroupMessage(id: string): BotGroupMessage | null {
    const row = this.db
      .prepare('SELECT sequence, group_id, record FROM bot_group_messages WHERE id = ?')
      .get(id)
    const message = row && this.messageRowFromDb(row)
    return message?.id === id && message.groupId === row?.group_id ? message : null
  }

  getBotGroupRemoteAskMessage(requestId: string): BotGroupMessage | null {
    const row = this.db
      .prepare('SELECT message_id FROM bot_group_remote_asks WHERE request_id = ?')
      .get(requestId)
    return row ? this.getBotGroupMessage(String(row.message_id)) : null
  }

  getBotGroupOperationMessage(operationId: string): BotGroupMessage | null {
    const row = this.db
      .prepare('SELECT message_id FROM bot_group_operations WHERE operation_id = ?')
      .get(operationId)
    return row ? this.getBotGroupMessage(String(row.message_id)) : null
  }

  appendBotGroupMessage(
    message: Omit<BotGroupMessage, 'sequence'>,
    contexts = new Map<string, string>()
  ): BotGroupMessage {
    runBotGroupTransaction(this.db, () => {
      this.db
        .prepare('INSERT INTO bot_group_messages(id, group_id, record) VALUES (?, ?, ?)')
        .run(message.id, message.groupId, JSON.stringify(message))
      for (const { requestId } of message.remoteAsks ?? []) {
        this.db
          .prepare(
            'INSERT OR IGNORE INTO bot_group_remote_asks(request_id, message_id) VALUES (?, ?)'
          )
          .run(requestId, message.id)
      }
      // Shadow public event, committed atomically with the message. Existing agents still read only old paths.
      appendTeamEvent.call(
        { db: this.db },
        {
          groupId: message.groupId,
          roomId: message.threadId ?? '',
          kind: 'message.posted',
          actor: messageEventActor(message.author),
          ...(message.turns[0] ? { operationId: message.turns[0].operationId } : {}),
          entityKind: 'message',
          entityId: message.id,
          entityRevision: 1,
          payload: {
            messageId: message.id,
            author: message.author,
            text: message.text,
            ...(message.images?.length ? { images: message.images } : {}),
            ...(message.threadId ? { threadId: message.threadId } : {}),
            ...(message.rootRequestId ? { rootRequestId: message.rootRequestId } : {}),
            ...(message.rootSequence !== undefined ? { rootSequence: message.rootSequence } : {})
          },
          sourceKind: 'message',
          sourceKey: `message:${message.id}:posted`,
          createdAt: message.createdAt
        }
      )
      for (const { operationId } of message.turns) {
        this.linkOperation(operationId, message.id)
        const context = contexts.get(operationId)
        if (context !== undefined) {
          this.db
            .prepare(
              'INSERT INTO bot_group_pending(operation_id, group_id, context) VALUES (?, ?, ?)'
            )
            .run(operationId, message.groupId, context)
        }
      }
    })
    const stored = this.getBotGroupMessage(message.id)
    if (!stored) {
      throw new Error('The group message was not stored.')
    }
    return stored
  }

  updateBotGroupMessage({ sequence: _sequence, ...message }: BotGroupMessage): void {
    const turns = message.turns.map(({ workerDispatchIds: _workers, ...turn }) => turn)
    const previousRow = this.db
      .prepare('SELECT record FROM bot_group_messages WHERE id = ? AND group_id = ?')
      .get(message.id, message.groupId) as { record?: string } | undefined
    let previous: BotGroupMessage | null = null
    try {
      previous = previousRow?.record ? (JSON.parse(previousRow.record) as BotGroupMessage) : null
    } catch {
      previous = null
    }
    this.db.exec('SAVEPOINT bot_group_message_update')
    try {
      this.db
        .prepare('UPDATE bot_group_messages SET record = ? WHERE id = ? AND group_id = ?')
        .run(JSON.stringify({ ...message, turns }), message.id, message.groupId)
      for (const turn of turns) {
        const before = previous?.turns.find((item) => item.operationId === turn.operationId)
        // Completion is a one-way transition. Later projections of the same turn must not rewrite its event.
        if (turn.reply === undefined || before?.reply !== undefined) continue
        appendTeamEvent.call(
          { db: this.db },
          {
            groupId: message.groupId,
            roomId: message.threadId ?? '',
            kind: 'message.reply_completed',
            actor: { kind: 'bot', id: turn.botId, name: turn.botName },
            operationId: turn.operationId,
            entityKind: 'message',
            entityId: message.id,
            entityRevision: 2,
            payload: {
              messageId: message.id,
              operationId: turn.operationId,
              botId: turn.botId,
              botName: turn.botName,
              reply: turn.reply,
              ...(turn.outcome !== undefined ? { outcome: turn.outcome } : {}),
              ...(turn.durationMs !== undefined ? { durationMs: turn.durationMs } : {})
            },
            sourceKind: 'turn',
            sourceKey: `turn:${turn.operationId}:completed`,
            createdAt: message.createdAt
          }
        )
      }
      this.db.exec('RELEASE bot_group_message_update')
    } catch (error) {
      this.db.exec('ROLLBACK TO bot_group_message_update')
      this.db.exec('RELEASE bot_group_message_update')
      throw error
    }
  }

  retargetBotGroupMessage(messageId: string, operationId: string): void {
    const message = this.getBotGroupMessage(messageId)
    if (!message?.turns[0]) {
      return
    }
    runBotGroupTransaction(this.db, () => {
      const { error: _error, failure: _failure, ...turn } = message.turns[0]
      this.updateBotGroupMessage({ ...message, turns: [{ ...turn, operationId }] })
      this.linkOperation(operationId, messageId)
    })
  }

  bindBotGroupWorker(dispatchId: string, operationId: string): void {
    this.db
      .prepare(
        'INSERT OR IGNORE INTO bot_group_worker_operations(dispatch_id, operation_id) VALUES (?, ?)'
      )
      .run(dispatchId, operationId)
  }

  getBotGroupWorkerOperation(dispatchId: string): string | null {
    const row = this.db
      .prepare('SELECT operation_id FROM bot_group_worker_operations WHERE dispatch_id = ?')
      .get(dispatchId)
    return row ? String(row.operation_id) : null
  }

  listPendingBotGroupTurns(): PendingGroupTurn[] {
    return this.db
      .prepare('SELECT operation_id FROM bot_group_pending')
      .all()
      .flatMap((row) => {
        const message = this.getBotGroupOperationMessage(String(row.operation_id))
        const turn = message?.turns.find((turn) => turn.operationId === row.operation_id)
        return message && turn ? [{ message, turn }] : []
      })
  }

  getBotGroupPendingContext(operationId: string): string | null {
    const row = this.db
      .prepare('SELECT context FROM bot_group_pending WHERE operation_id = ?')
      .get(operationId)
    return row ? String(row.context) : null
  }

  markBotGroupOperationsDelivered(operationIds: readonly string[]): void {
    const remove = this.db.prepare('DELETE FROM bot_group_pending WHERE operation_id = ?')
    for (const operationId of operationIds) {
      remove.run(operationId)
    }
  }

  findBotGroupMailLine(sessionId: string, mailId: string): BotGroupMessage | null {
    const prefix = `mail:${sessionId}:`
    const id = this.db
      .prepare(
        `SELECT id FROM bot_group_messages WHERE id >= ? AND id < ? AND instr(id, ?) > 0
       ORDER BY sequence DESC`
      )
      .all(prefix, `${prefix}\uffff`, mailId)
      .map((row) => String(row.id))
      .find((candidate) =>
        candidate.slice(prefix.length).split('#', 1)[0]?.split(',').includes(mailId)
      )
    return id ? this.getBotGroupMessage(id) : null
  }
}

type MessageDbConnection = { db: Database.Database }

/**
 * Compatibility wrappers for fork callers that used the old mixin exports.
 * New code should hold a `BotGroupMessageStore` (available as `BotGroupDb.messages`).
 */
export function listBotGroupMessages(
  this: MessageDbConnection,
  groupId: string,
  limit = 40,
  beforeSequence = Number.MAX_SAFE_INTEGER
): BotGroupMessage[] {
  return new BotGroupMessageStore(this.db).listBotGroupMessages(groupId, limit, beforeSequence)
}

export function listBotGroupRoomMessages(
  this: MessageDbConnection,
  groupId: string,
  threadId: string | undefined,
  limit = 40,
  beforeSequence = Number.MAX_SAFE_INTEGER
): BotGroupMessage[] {
  return new BotGroupMessageStore(this.db).listBotGroupRoomMessages(
    groupId,
    threadId,
    limit,
    beforeSequence
  )
}

export function getBotGroupMessage(
  this: MessageDbConnection,
  messageId: string
): BotGroupMessage | null {
  return new BotGroupMessageStore(this.db).getBotGroupMessage(messageId)
}

export function getBotGroupRemoteAskMessage(
  this: MessageDbConnection,
  requestId: string
): BotGroupMessage | null {
  return new BotGroupMessageStore(this.db).getBotGroupRemoteAskMessage(requestId)
}

export function getBotGroupOperationMessage(
  this: MessageDbConnection,
  operationId: string
): BotGroupMessage | null {
  return new BotGroupMessageStore(this.db).getBotGroupOperationMessage(operationId)
}

export function appendBotGroupMessage(
  this: MessageDbConnection,
  message: Omit<BotGroupMessage, 'sequence'>,
  contexts = new Map<string, string>()
): BotGroupMessage {
  return new BotGroupMessageStore(this.db).appendBotGroupMessage(message, contexts)
}

export function updateBotGroupMessage(this: MessageDbConnection, message: BotGroupMessage): void {
  new BotGroupMessageStore(this.db).updateBotGroupMessage(message)
}

export function retargetBotGroupMessage(
  this: MessageDbConnection,
  messageId: string,
  operationId: string
): void {
  new BotGroupMessageStore(this.db).retargetBotGroupMessage(messageId, operationId)
}

export function bindBotGroupWorker(
  this: MessageDbConnection,
  dispatchId: string,
  operationId: string
): void {
  new BotGroupMessageStore(this.db).bindBotGroupWorker(dispatchId, operationId)
}

export function getBotGroupWorkerOperation(
  this: MessageDbConnection,
  dispatchId: string
): string | null {
  return new BotGroupMessageStore(this.db).getBotGroupWorkerOperation(dispatchId)
}

export function listPendingBotGroupTurns(this: MessageDbConnection): PendingGroupTurn[] {
  return new BotGroupMessageStore(this.db).listPendingBotGroupTurns()
}

export function getBotGroupPendingContext(
  this: MessageDbConnection,
  operationId: string
): string | null {
  return new BotGroupMessageStore(this.db).getBotGroupPendingContext(operationId)
}

export function markBotGroupOperationsDelivered(
  this: MessageDbConnection,
  operationIds: readonly string[]
): void {
  new BotGroupMessageStore(this.db).markBotGroupOperationsDelivered(operationIds)
}

export function findBotGroupMailLine(
  this: MessageDbConnection,
  sessionId: string,
  mailId: string
): BotGroupMessage | null {
  return new BotGroupMessageStore(this.db).findBotGroupMailLine(sessionId, mailId)
}

// Room-mail helpers now live on BotGroupMailStore; these wrappers preserve the old export names.
export function listBotGroupRemoteAnswerMessages(
  this: MessageDbConnection,
  address: string,
  environmentId: string,
  requestId: string
): MessageRow[] {
  return new BotGroupMailStore(this.db).listBotGroupRemoteAnswerMessages(
    address,
    environmentId,
    requestId
  )
}

export function listUnreadBotGroupRoomMail(
  this: MessageDbConnection,
  address: string
): UnreadBotGroupRoomMailRow[] {
  return new BotGroupMailStore(this.db).listUnreadBotGroupRoomMail(address)
}

export function listBotGroupIdsWithUnreadRoomMail(this: MessageDbConnection): string[] {
  return new BotGroupMailStore(this.db).listBotGroupIdsWithUnreadRoomMail()
}
