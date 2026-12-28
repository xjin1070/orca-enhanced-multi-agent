import * as z from 'zod'
import { AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT } from '../../agent-session/agent-session-attachments'
import { BotNameSchema } from '../core/bot-record-schemas'
import {
  BotGroupRemoteBotsSchema as RemoteBots,
  BotGroupThreadName as ThreadName,
  BotGroupReplyMode
} from './bot-group-schema'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

const GroupId = lazyZodSchema(() => z.object({ groupId: z.string().min(1) }))
/** A room in the group: one of its threads, or the original room when absent. */
const Room = lazyZodSchema(() => GroupId.extend({ threadId: z.string().min(1).optional() }))
const Revision = lazyZodSchema(() => GroupId.extend({ revision: z.number().int().positive() }))

export const BotGroupCreate = lazyZodSchema(() =>
  z.object({
    name: BotNameSchema,
    botIds: z.array(z.string().min(1)).min(1).max(32),
    remoteBots: RemoteBots.optional(),
    openTab: z.boolean().optional(),
    // Same shape as `ClientWriteId`; importing it puts the RPC primitives in the journal reader worker.
    clientWriteId: z.string().min(1).max(128).optional()
  })
)

export const BotGroupReplyPosition = lazyZodSchema(() =>
  z.object({ anchor: z.number().int().nonnegative(), id: z.number().int().nonnegative() })
)
const BotGroupReplyRangeSchema = lazyZodSchema(() =>
  z.object({
    first: z.number().int().positive(),
    last: z.number().int().positive(),
    afterId: z.number().int().nonnegative().optional(),
    throughId: z.number().int().nonnegative(),
    after: BotGroupReplyPosition.optional()
  })
)
export type BotGroupReplyRange = z.infer<typeof BotGroupReplyRangeSchema>

export const BotGroupRead = lazyZodSchema(() =>
  Room.extend({
    beforeSequence: z.number().int().positive().optional(),
    includeReplies: z.boolean().optional(),
    replyRange: BotGroupReplyRangeSchema.optional()
  })
)

export const BotGroupTurnRows = lazyZodSchema(() => Room.extend({ operationId: z.string().min(1) }))

export const BotGroupUpdate = lazyZodSchema(() =>
  Revision.extend({
    name: BotNameSchema.optional(),
    botIds: z.array(z.string().min(1)).min(1).max(32).optional(),
    /** The whole remote roster when present; absent keeps it. */
    remoteBots: RemoteBots.optional(),
    replyMode: BotGroupReplyMode.optional()
  })
)

export const BotGroupReorder = lazyZodSchema(() =>
  GroupId.extend({ sidebarOrder: z.number().int().nonnegative() })
)

export const BotGroupSend = lazyZodSchema(() =>
  Revision.extend({
    threadId: Room.shape.threadId,
    messageId: z.string().uuid(),
    followUps: z.enum(['steer', 'queue']).optional(),
    followUpDelivery: z.enum(['steer', 'queue', 'interrupt']).optional(),
    text: z.string().trim().max(100_000),
    images: z
      .array(z.string().min(1).max(4096))
      .max(AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT, 'Group messages take up to 20 images.')
      .optional()
  }).refine(
    (value) => value.text.length > 0 || (value.images?.length ?? 0) > 0,
    'Message text or image is required.'
  )
)

export const BotGroupStop = lazyZodSchema(() =>
  Room.extend({ botId: z.string().min(1).optional() })
)

/** Owner pauses or resumes one Bot's participation in this group only. */
export const BotGroupMemberPause = lazyZodSchema(() =>
  GroupId.extend({ botId: z.string().min(1), paused: z.boolean() })
)
export const BotGroupNewThread = lazyZodSchema(() =>
  GroupId.extend({ openTab: z.boolean().optional() })
)

/** A thread named by hand. */
export const BotGroupRenameThread = lazyZodSchema(() =>
  Room.required({ threadId: true }).extend({ title: ThreadName })
)

export const BotGroupDelete = GroupId

/** SHA-256 of the backup directory's exact manifest.json bytes; pins the snapshot a dry-run verified. */
const MigrationBackupDigest = z.string().regex(/^[a-f0-9]{64}$/)
const MigrationPlanPayload = lazyZodSchema(() =>
  z.object({
    version: z.literal(1),
    groupId: z.string().min(1),
    groupName: z.string(),
    expectedRevision: z.number().int().positive(),
    existingSeatSessionIds: z.array(z.string()).max(0),
    legacyMembers: z
      .array(z.object({ botId: z.string().min(1), sessionId: z.string().min(1) }))
      .min(1)
      .max(256),
    memoryPolicy: z.literal('empty'),
    backupPath: z.string().trim().min(1).max(4096),
    backupDigest: MigrationBackupDigest,
    createdAt: z.number().finite()
  })
)
/** Owner-only dry-run: verifies a backup directory and plans seats without writing anything. */
export const BotGroupSeatMigrationPlanRequest = lazyZodSchema(() =>
  GroupId.extend({
    memoryPolicy: z.literal('empty'),
    backupPath: z.string().trim().min(1).max(4096)
  })
)
/** Owner-only execution of a plan returned by the dry-run, re-verified against live state before switching. */
export const BotGroupSeatMigrationExecute = lazyZodSchema(() =>
  z.object({ plan: MigrationPlanPayload })
)

/** Test-build only: enqueue a synthetic structured mailbox turn when ORCA_TEAM_MAIL_DRILL=deliver. */
export const BotGroupMailDrill = lazyZodSchema(() =>
  GroupId.extend({ botId: z.string().min(1), text: z.string().min(1).max(4000) })
)

/** Read-only original team events for one member, paginated ascending by seq. */
export const BotGroupTeamContextOriginals = lazyZodSchema(() =>
  GroupId.extend({
    memberId: z.string().min(1),
    roomId: z.string(),
    botId: z.string().min(1).optional(),
    fromSeq: z.number().int().positive(),
    throughSeq: z.number().int().nonnegative().optional(),
    limit: z.number().int().min(1).max(200).optional()
  })
)
