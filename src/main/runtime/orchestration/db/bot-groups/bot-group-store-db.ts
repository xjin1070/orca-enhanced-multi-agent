import type Database from '../../../../sqlite/sync-database'
import {
  BotGroupLatestSchema,
  BotGroupSchema,
  LegacyBotGroupSchema,
  type LegacyBotGroup
} from '../../../../../shared/bots/groups/bot-group-schema'
import { sliceAtCodeUnitLimit } from '../../../../../shared/text/surrogate-safe-text-slice'
import type { BotGroup, BotGroupLatest } from '../../../../../shared/bots/groups/bot-group'
import { botGroupRoomMailAddress } from '../../../../../shared/bots/groups/bot-group-room-mail'
import type { OrchestrationDb } from '../orchestration-db'
import { withoutClearedRoster } from '../../../../bots/groups/bot-group-store-tables'
import { BotGroupMessageStore, runBotGroupTransaction } from './bot-group-messages-db'
import { parseRecord, readRecords } from './bot-group-records-db'
import { BotGroupMailStore, botGroupStorageState, hasBotGroupTable } from './bot-group-peer-mail-db'
import { teamEventDbMethods } from './team-events-db'
import {
  BotGroupReplyIntentStore,
  ensureBotGroupReplyIntents,
  MAX_REPLY_ORDER,
  validLatestOrder
} from './bot-group-reply-intents-db'
import { BotGroupReplyStore, ensureBotGroupReplyTables } from './bot-group-posted-replies-db'

export type { PendingGroupTurn } from './bot-group-messages-db'
export type { UnreadBotGroupRoomMailRow } from './bot-group-peer-mail-db'
export type BotGroupLatestOrder = { post: number } | { after: number; reply: number; tie?: number }

const KEPT_FIELDS = [
  ['bot_groups', 'remoteMembers'],
  ['bot_group_messages', 'images'],
  ['bot_group_messages', 'remoteAsks'],
  ['bot_group_messages', 'mailFollowUp']
] as const

function keepFieldTrigger(table: string, field: string): string {
  const path = `'$.${field}'`
  const scope = field === 'mailFollowUp' ? "substr(NEW.id, 1, 5) = 'mail:' AND " : ''
  return `CREATE TRIGGER IF NOT EXISTS ${table}_keep_${field} AFTER UPDATE OF record ON ${table}
    WHEN ${scope}json_type(NEW.record, ${path}) IS NULL AND json_type(OLD.record, ${path}) IS NOT NULL
    BEGIN
      UPDATE ${table} SET record = json_set(record, ${path}, OLD.record -> ${path}) WHERE rowid = NEW.rowid;
    END;`
}

function indexRemoteAsks(db: Database.Database): boolean {
  db.exec('SAVEPOINT bot_group_remote_asks')
  try {
    const dropsRows = db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'trigger' AND name = 'bot_group_messages_drop_remote_asks'"
      )
      .get()
    if (!dropsRows) {
      db.exec(`CREATE TRIGGER bot_group_messages_drop_remote_asks AFTER DELETE ON bot_group_messages
          BEGIN DELETE FROM bot_group_remote_asks WHERE message_id = OLD.id; END;
        DELETE FROM bot_group_remote_asks WHERE message_id NOT IN (SELECT id FROM bot_group_messages);`)
    }
    const scanned = db
      .prepare('SELECT sequence FROM bot_group_remote_asks_scanned WHERE id = 1')
      .get()
    const indexStmt = db.prepare(
      `WITH m AS (
          SELECT id, CASE WHEN json_valid(record) THEN record ELSE '{}' END AS record
          FROM bot_group_messages WHERE sequence > ?)
        INSERT OR IGNORE INTO bot_group_remote_asks(request_id, message_id)
        SELECT json_extract(m.record, ask.fullkey || '.requestId'), m.id
        FROM m, json_each(m.record, '$.remoteAsks') ask
        WHERE json_type(m.record, ask.fullkey || '.requestId') = 'text'`
    )
    indexStmt.run(Number(scanned?.sequence ?? 0))
    db.exec(`INSERT OR REPLACE INTO bot_group_remote_asks_scanned(id, sequence)
        SELECT 1, coalesce(max(sequence), 0) FROM bot_group_messages;
      RELEASE bot_group_remote_asks;`)
    return true
  } catch (error) {
    db.exec('ROLLBACK TO bot_group_remote_asks')
    db.exec('RELEASE bot_group_remote_asks')
    console.warn('[bot-groups] could not index remote questions', error)
    return false
  }
}

function ensureBotGroupTablesOn(db: Database.Database): boolean {
  db.exec(`CREATE TABLE IF NOT EXISTS bot_groups (id TEXT PRIMARY KEY, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_group_messages (
      sequence INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
      group_id TEXT NOT NULL, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_group_operations (operation_id TEXT PRIMARY KEY, message_id TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_group_pending (operation_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, context TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS bot_group_worker_operations (dispatch_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS bot_group_worker_operation ON bot_group_worker_operations(operation_id);
    CREATE TABLE IF NOT EXISTS bot_group_peer_mail_operations (message_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS bot_group_peer_mail_operation ON bot_group_peer_mail_operations(operation_id);
    CREATE INDEX IF NOT EXISTS bot_group_messages_room ON bot_group_messages(group_id, sequence);
    CREATE INDEX IF NOT EXISTS bot_group_messages_thread
      ON bot_group_messages(group_id, coalesce(json_extract(record, '$.threadId'), ''), sequence);
    CREATE TABLE IF NOT EXISTS bot_group_sidebar (group_id TEXT PRIMARY KEY, sidebar_order INTEGER, latest TEXT);
    CREATE TABLE IF NOT EXISTS bot_group_remote_asks (request_id TEXT PRIMARY KEY, message_id TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS bot_group_remote_asks_message ON bot_group_remote_asks(message_id);
    CREATE TABLE IF NOT EXISTS bot_group_remote_asks_scanned (id INTEGER PRIMARY KEY CHECK (id = 1), sequence INTEGER NOT NULL);`)
  ensureBotGroupReplyTables(db)
  ensureBotGroupReplyIntents(db)
  for (const [table, field] of KEPT_FIELDS) {
    db.exec(keepFieldTrigger(table, field))
  }
  return indexRemoteAsks(db)
}

export class UnreadableBotGroupError extends Error {}

export class BotGroupRecordStore {
  constructor(private readonly db: Database.Database) {}

  readBotGroupsIncludingLegacy(): (BotGroup | LegacyBotGroup)[] {
    return readRecords(this.db, true)
  }

  listBotGroups(strict = false, possibleSessionId?: string): BotGroup[] {
    return readRecords(this.db, strict, possibleSessionId).flatMap((group) =>
      'folderWorkspaceId' in group ? [withoutClearedRoster(group)] : []
    )
  }

  listBotGroupListing(): BotGroup[] {
    const rows = this.db
      .prepare('SELECT group_id, sidebar_order, latest FROM bot_group_sidebar')
      .all()
    const sidebar = new Map(rows.map((row) => [row.group_id, row]))
    return this.listBotGroups().map((group) => {
      const row = sidebar.get(group.id)
      const latest = row?.latest
        ? BotGroupLatestSchema.safeParse(parseRecord(row.latest)).data
        : null
      return {
        ...group,
        ...(typeof row?.sidebar_order === 'number' ? { sidebarOrder: row.sidebar_order } : {}),
        ...(latest ? { latest } : {})
      }
    })
  }

  setBotGroupSidebarOrder(groupId: string, sidebarOrder: number): void {
    this.db
      .prepare(
        'INSERT INTO bot_group_sidebar(group_id, sidebar_order) VALUES (?, ?) ON CONFLICT(group_id) DO UPDATE SET sidebar_order = excluded.sidebar_order'
      )
      .run(groupId, sidebarOrder)
  }

  setBotGroupLatest(groupId: string, latest: BotGroupLatest, order: BotGroupLatestOrder): boolean {
    const text = sliceAtCodeUnitLimit(latest.text.replace(/\s+/g, ' ').trim(), 500)
    const sequence = 'post' in order ? order.post : order.after
    const tie = 'post' in order ? -1 : order.reply
    const replyTie = 'post' in order ? undefined : order.tie
    if (tie > MAX_REPLY_ORDER || (replyTie !== undefined && replyTie > MAX_REPLY_ORDER)) {
      throw new RangeError('Invalid group reply order.')
    }
    const result = this.db
      .prepare(
        `INSERT INTO bot_group_sidebar(group_id, latest) VALUES (?, ?) ON CONFLICT(group_id) DO UPDATE SET latest = excluded.latest
       WHERE CASE WHEN ${validLatestOrder} THEN
         (json_extract(latest, '$.sequence'), json_extract(latest, '$.tie'), coalesce(json_extract(latest, '$.replyTie'), 0))
         < (json_extract(excluded.latest, '$.sequence'), json_extract(excluded.latest, '$.tie'), coalesce(json_extract(excluded.latest, '$.replyTie'), 0))
       ELSE 1 END`
      )
      .run(groupId, JSON.stringify({ ...latest, text, sequence, tie, replyTie }))
    return Number(result.changes) > 0
  }

  listLegacyBotGroups(): LegacyBotGroup[] {
    return readRecords(this.db).filter((group) => 'anchorSessionId' in group)
  }

  readBotGroupRecord(id: string): BotGroup | 'missing' | 'unreadable' {
    const row = this.db.prepare('SELECT record FROM bot_groups WHERE id = ?').get(id)
    if (!row) {
      return 'missing'
    }
    const group = BotGroupSchema.safeParse(parseRecord(row.record)).data
    return group && group.id === id ? withoutClearedRoster(group) : 'unreadable'
  }

  getBotGroup(id: string): BotGroup {
    const group = this.readBotGroupRecord(id)
    if (group === 'missing') {
      throw new Error('Group not found.')
    }
    if (group === 'unreadable') {
      throw new UnreadableBotGroupError('Could not verify the group record.')
    }
    return group
  }

  botGroupExists(groupId: string): boolean {
    return this.db.prepare('SELECT 1 FROM bot_groups WHERE id = ?').get(groupId) !== undefined
  }

  putBotGroup(group: BotGroup | LegacyBotGroup): void {
    this.db
      .prepare(
        'INSERT INTO bot_groups(id, record) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET record = excluded.record'
      )
      .run(group.id, JSON.stringify({ ...group, remoteMembers: group.remoteMembers ?? [] }))
  }

  deleteBotGroup(groupId: string): void {
    this.db.exec(
      `CREATE TABLE IF NOT EXISTS bot_group_announcements (group_id TEXT PRIMARY KEY, version INTEGER NOT NULL, record TEXT NOT NULL, updated_at INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS bot_group_announcement_reads (group_id TEXT NOT NULL, bot_id TEXT NOT NULL, version INTEGER NOT NULL, acknowledged_at INTEGER NOT NULL, PRIMARY KEY (group_id, bot_id)); CREATE TABLE IF NOT EXISTS bot_group_tasks (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, ordinal INTEGER NOT NULL, revision INTEGER NOT NULL, record TEXT NOT NULL, updated_at INTEGER NOT NULL);`
    )
    const ofGroup = 'SELECT id FROM bot_group_messages WHERE group_id = ?'
    const ops = `SELECT operation_id FROM bot_group_operations WHERE message_id IN (${ofGroup})`
    runBotGroupTransaction(this.db, () => {
      for (const statement of [
        `DELETE FROM bot_group_worker_operations WHERE operation_id IN (${ops})`,
        `DELETE FROM bot_group_peer_mail_operations WHERE operation_id IN (${ops})`,
        `DELETE FROM bot_group_operations WHERE message_id IN (${ofGroup})`,
        `DELETE FROM bot_group_remote_asks WHERE message_id IN (${ofGroup})`,
        'DELETE FROM bot_group_pending WHERE group_id = ?',
        'DELETE FROM bot_group_messages WHERE group_id = ?',
        'DELETE FROM bot_group_sidebar WHERE group_id = ?',
        'DELETE FROM bot_group_announcement_reads WHERE group_id = ?',
        'DELETE FROM bot_group_announcements WHERE group_id = ?',
        'DELETE FROM bot_group_tasks WHERE group_id = ?',
        'DELETE FROM bot_groups WHERE id = ?'
      ]) {
        this.db.prepare(statement).run(groupId)
      }
      // Team events/cursors/batches/summaries and room/seat mode state live in this same database
      // and are group-scoped. Delete them in the same transaction, but never create team tables
      // just to delete a group. Keep team_events last so earlier deletes are all inside the savepoint.
      for (const table of [
        'team_context_room_modes',
        'team_context_seat_modes',
        'team_member_batches',
        'team_context_summaries',
        'team_member_cursors',
        'team_events'
      ] as const) {
        const present = this.db
          .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
          .get(table)
        if (present) this.db.prepare(`DELETE FROM ${table} WHERE group_id = ?`).run(groupId)
      }
    })
  }

  // A damaged revision or roster does not obscure an otherwise verifiable home.
  botGroupOwnsFolder(folderId: string): boolean {
    const home = BotGroupSchema.pick({ folderWorkspaceId: true })
    const ownership = LegacyBotGroupSchema.pick({ id: true, anchorSessionId: true })
      .partial({ anchorSessionId: true })
      .extend({
        folderWorkspaceId: home.shape.folderWorkspaceId.optional(),
        reservedHome: home.optional()
      })
    const rows = this.db.prepare('SELECT id, record FROM bot_groups').all()
    return rows.some((row) => {
      const room = ownership.safeParse(parseRecord(row.record)).data
      if (!room || room.id !== row.id || (!room.folderWorkspaceId && !room.anchorSessionId)) {
        throw new Error('Could not verify all group home folders.')
      }
      return (
        room.folderWorkspaceId === folderId || room.reservedHome?.folderWorkspaceId === folderId
      )
    })
  }
}

/** Every group store over one connection; `BotGroupStore` also opens one without an orchestration database. */
export class BotGroupDb {
  readonly records: BotGroupRecordStore
  readonly messages: BotGroupMessageStore
  readonly replies: BotGroupReplyStore
  readonly replyIntents: BotGroupReplyIntentStore
  readonly mail: BotGroupMailStore

  constructor(private readonly db: Database.Database) {
    this.records = new BotGroupRecordStore(db)
    this.messages = new BotGroupMessageStore(db)
    this.replies = new BotGroupReplyStore(db)
    this.replyIntents = new BotGroupReplyIntentStore(db)
    this.mail = new BotGroupMailStore(db)
  }

  ensureBotGroupTables(): boolean {
    return ensureBotGroupTablesOn(this.db)
  }

  botGroupStorageState(): 'absent' | 'empty' | 'populated' {
    return botGroupStorageState(this.db)
  }

  /** Without a room there is no post left to receive a late answer. */
  retireDeletedBotGroupMail(orchestration: OrchestrationDb, groupId: string): boolean {
    if (!hasBotGroupTable(this.db) || this.records.botGroupExists(groupId)) {
      return false
    }
    const rows = this.mail.listUnreadBotGroupRoomMail(botGroupRoomMailAddress(groupId))
    orchestration.inbox.markAsRead(
      rows.map((row) => row.id),
      { kind: 'orca' }
    )
    return true
  }

  runBotGroupTransaction(work: () => void): void {
    runBotGroupTransaction(this.db, work)
  }
}

/**
 * Compatibility bridge for fork callers that used the old mixin connection
 * (`botGroupStoreConnection(db).method(...)`) instead of `BotGroupDb` stores.
 * New code should use `new BotGroupDb(db)` and its records/messages/replies/replyIntents/mail fields.
 */
function legacyBotGroupStoreMethods(backend: BotGroupDb) {
  return {
    ...teamEventDbMethods,
    ensureBotGroupTables: () => backend.ensureBotGroupTables(),
    runBotGroupTransaction: (work: () => void) => backend.runBotGroupTransaction(work),
    listBotGroups: (...args: Parameters<BotGroupRecordStore['listBotGroups']>) =>
      backend.records.listBotGroups(...args),
    readBotGroupsIncludingLegacy: () => backend.records.readBotGroupsIncludingLegacy(),
    listBotGroupListing: () => backend.records.listBotGroupListing(),
    setBotGroupSidebarOrder: (
      ...args: Parameters<BotGroupRecordStore['setBotGroupSidebarOrder']>
    ) => backend.records.setBotGroupSidebarOrder(...args),
    setBotGroupLatest: (...args: Parameters<BotGroupRecordStore['setBotGroupLatest']>) =>
      backend.records.setBotGroupLatest(...args),
    listLegacyBotGroups: () => backend.records.listLegacyBotGroups(),
    readBotGroupRecord: (...args: Parameters<BotGroupRecordStore['readBotGroupRecord']>) =>
      backend.records.readBotGroupRecord(...args),
    getBotGroup: (...args: Parameters<BotGroupRecordStore['getBotGroup']>) =>
      backend.records.getBotGroup(...args),
    botGroupExists: (...args: Parameters<BotGroupRecordStore['botGroupExists']>) =>
      backend.records.botGroupExists(...args),
    putBotGroup: (...args: Parameters<BotGroupRecordStore['putBotGroup']>) =>
      backend.records.putBotGroup(...args),
    deleteBotGroup: (...args: Parameters<BotGroupRecordStore['deleteBotGroup']>) =>
      backend.records.deleteBotGroup(...args),
    botGroupOwnsFolder: (...args: Parameters<BotGroupRecordStore['botGroupOwnsFolder']>) =>
      backend.records.botGroupOwnsFolder(...args),
    storedBotGroupReplyOrder: () => backend.replyIntents.storedBotGroupReplyOrder(),
    reserveBotGroupReplyIntent: (
      ...args: Parameters<BotGroupReplyIntentStore['reserveBotGroupReplyIntent']>
    ) => backend.replyIntents.reserveBotGroupReplyIntent(...args),
    listBotGroupReplyIntents: (
      ...args: Parameters<BotGroupReplyIntentStore['listBotGroupReplyIntents']>
    ) => backend.replyIntents.listBotGroupReplyIntents(...args),
    deleteBotGroupReplyIntent: (
      ...args: Parameters<BotGroupReplyIntentStore['deleteBotGroupReplyIntent']>
    ) => backend.replyIntents.deleteBotGroupReplyIntent(...args),
    postBotGroupReply: (...args: Parameters<BotGroupReplyStore['postBotGroupReply']>) =>
      backend.replies.postBotGroupReply(...args),
    latestBotGroupReplyId: (...args: Parameters<BotGroupReplyStore['latestBotGroupReplyId']>) =>
      backend.replies.latestBotGroupReplyId(...args),
    listBotGroupRoomReplyWakes: (
      ...args: Parameters<BotGroupReplyStore['listBotGroupRoomReplyWakes']>
    ) => backend.replies.listBotGroupRoomReplyWakes(...args),
    findBotGroupReplyAnchor: (...args: Parameters<BotGroupReplyStore['findBotGroupReplyAnchor']>) =>
      backend.replies.findBotGroupReplyAnchor(...args),
    bindBotGroupPeerMail: (...args: Parameters<BotGroupMailStore['bindBotGroupPeerMail']>) =>
      backend.mail.bindBotGroupPeerMail(...args),
    getBotGroupPeerMailOperation: (
      ...args: Parameters<BotGroupMailStore['getBotGroupPeerMailOperation']>
    ) => backend.mail.getBotGroupPeerMailOperation(...args),
    listBotGroupRemoteAnswerMessages: (
      ...args: Parameters<BotGroupMailStore['listBotGroupRemoteAnswerMessages']>
    ) => backend.mail.listBotGroupRemoteAnswerMessages(...args),
    listUnreadBotGroupRoomMail: (
      ...args: Parameters<BotGroupMailStore['listUnreadBotGroupRoomMail']>
    ) => backend.mail.listUnreadBotGroupRoomMail(...args),
    listBotGroupIdsWithUnreadRoomMail: () => backend.mail.listBotGroupIdsWithUnreadRoomMail(),
    listBotGroupMessages: (...args: Parameters<BotGroupMessageStore['listBotGroupMessages']>) =>
      backend.messages.listBotGroupMessages(...args),
    listBotGroupRoomMessages: (
      ...args: Parameters<BotGroupMessageStore['listBotGroupRoomMessages']>
    ) => backend.messages.listBotGroupRoomMessages(...args),
    getBotGroupMessage: (...args: Parameters<BotGroupMessageStore['getBotGroupMessage']>) =>
      backend.messages.getBotGroupMessage(...args),
    getBotGroupRemoteAskMessage: (
      ...args: Parameters<BotGroupMessageStore['getBotGroupRemoteAskMessage']>
    ) => backend.messages.getBotGroupRemoteAskMessage(...args),
    getBotGroupOperationMessage: (
      ...args: Parameters<BotGroupMessageStore['getBotGroupOperationMessage']>
    ) => backend.messages.getBotGroupOperationMessage(...args),
    appendBotGroupMessage: (...args: Parameters<BotGroupMessageStore['appendBotGroupMessage']>) =>
      backend.messages.appendBotGroupMessage(...args),
    updateBotGroupMessage: (...args: Parameters<BotGroupMessageStore['updateBotGroupMessage']>) =>
      backend.messages.updateBotGroupMessage(...args),
    retargetBotGroupMessage: (
      ...args: Parameters<BotGroupMessageStore['retargetBotGroupMessage']>
    ) => backend.messages.retargetBotGroupMessage(...args),
    bindBotGroupWorker: (...args: Parameters<BotGroupMessageStore['bindBotGroupWorker']>) =>
      backend.messages.bindBotGroupWorker(...args),
    getBotGroupWorkerOperation: (
      ...args: Parameters<BotGroupMessageStore['getBotGroupWorkerOperation']>
    ) => backend.messages.getBotGroupWorkerOperation(...args),
    listPendingBotGroupTurns: () => backend.messages.listPendingBotGroupTurns(),
    getBotGroupPendingContext: (
      ...args: Parameters<BotGroupMessageStore['getBotGroupPendingContext']>
    ) => backend.messages.getBotGroupPendingContext(...args),
    markBotGroupOperationsDelivered: (
      ...args: Parameters<BotGroupMessageStore['markBotGroupOperationsDelivered']>
    ) => backend.messages.markBotGroupOperationsDelivered(...args),
    findBotGroupMailLine: (...args: Parameters<BotGroupMessageStore['findBotGroupMailLine']>) =>
      backend.messages.findBotGroupMailLine(...args)
  }
}

export function botGroupStoreConnection(db: Database.Database) {
  return { db, ...legacyBotGroupStoreMethods(new BotGroupDb(db)) }
}

type LegacyBotGroupStoreConnection = { db: Database.Database }

/** Compatibility export for fork callers of the old mixin-based store module. */
export type BotGroupStoreDbMethods = ReturnType<typeof legacyBotGroupStoreMethods>

export function ensureBotGroupTables(this: LegacyBotGroupStoreConnection): boolean {
  return ensureBotGroupTablesOn(this.db)
}

export function listBotGroups(
  this: LegacyBotGroupStoreConnection,
  strict = false,
  possibleSessionId?: string
): BotGroup[] {
  return new BotGroupDb(this.db).records.listBotGroups(strict, possibleSessionId)
}

export function listBotGroupListing(this: LegacyBotGroupStoreConnection): BotGroup[] {
  return new BotGroupDb(this.db).records.listBotGroupListing()
}

export function setBotGroupSidebarOrder(
  this: LegacyBotGroupStoreConnection,
  groupId: string,
  sidebarOrder: number
): void {
  new BotGroupDb(this.db).records.setBotGroupSidebarOrder(groupId, sidebarOrder)
}

export function setBotGroupLatest(
  this: LegacyBotGroupStoreConnection,
  groupId: string,
  latest: BotGroupLatest,
  order: BotGroupLatestOrder
): boolean {
  return new BotGroupDb(this.db).records.setBotGroupLatest(groupId, latest, order)
}

export function listLegacyBotGroups(this: LegacyBotGroupStoreConnection): LegacyBotGroup[] {
  return new BotGroupDb(this.db).records.listLegacyBotGroups()
}

export function getBotGroup(this: LegacyBotGroupStoreConnection, groupId: string): BotGroup {
  return new BotGroupDb(this.db).records.getBotGroup(groupId)
}

export function botGroupExists(this: LegacyBotGroupStoreConnection, groupId: string): boolean {
  return new BotGroupDb(this.db).records.botGroupExists(groupId)
}

export function putBotGroup(
  this: LegacyBotGroupStoreConnection,
  group: BotGroup | LegacyBotGroup
): void {
  new BotGroupDb(this.db).records.putBotGroup(group)
}

export function deleteBotGroup(this: LegacyBotGroupStoreConnection, groupId: string): void {
  new BotGroupDb(this.db).records.deleteBotGroup(groupId)
}

/** Compatibility installer for the old prototype mixin. New code should use `new BotGroupDb(db)`. */
export function attachBotGroupStoreDb(ctor: { prototype: object }): void {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only property names are read; the template backend never touches its placeholder connection.
  const methodNames = Object.keys(botGroupStoreConnection(undefined as never)).filter(
    (name) => name !== 'db'
  )
  for (const name of methodNames) {
    Object.defineProperty(ctor.prototype, name, {
      configurable: true,
      writable: true,
      value(this: LegacyBotGroupStoreConnection, ...args: unknown[]) {
        const methods = botGroupStoreConnection(this.db)
        const method: unknown = Reflect.get(methods, name)
        if (typeof method !== 'function') {
          throw new Error(`Missing legacy bot-group store method: ${name}`)
        }
        return Reflect.apply(method, methods, args)
      }
    })
  }
}
