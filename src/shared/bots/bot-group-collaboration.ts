import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export type BotGroupTaskStatus =
  | 'pending'
  | 'claimed'
  | 'in_progress'
  | 'blocked'
  | 'review'
  | 'done'
  | 'stopped'
  | 'failed'
  | 'canceled'
export type BotGroupTaskFollowUp = {
  question: string
  askedAt: number
  status: 'discussing' | 'reported'
  decision?: string
  decidedAt?: number
  reportedToBotId?: string
}
export type BotGroupTaskReviewArtifact = {
  /** Absolute file or directory path, or an http(s) URL, delivered with the acceptance report. */
  path: string
  kind?: 'file' | 'directory' | 'url' | 'missing'
}
export type BotGroupTaskReview = {
  /** The visible group reply holding the Agent's delivered summary and verification evidence. */
  messageId: string
  operationId: string
  /** Full Markdown delivery report (not just a one-line preview). */
  summary: string
  /** Files, directories or links explicitly attached to this acceptance submission. */
  artifacts?: BotGroupTaskReviewArtifact[]
  submittedAt: number
}
export type BotGroupTaskFailure = {
  /** Actual error or observable symptom reported by the assignee. */
  message: string
  /** Concrete recovery steps; shown alongside the error on an abnormal task. */
  solution: string
  reportedAt: number
}

export type BotGroupTask = {
  id: string
  groupId: string
  revision: number
  title: string
  description: string
  status: BotGroupTaskStatus
  assigneeBotId: string | null
  progress: number
  /** Rollup parents derive progress from their weighted children and reject manual progress edits. */
  progressMode?: 'manual' | 'rollup'
  weight: number
  priority: 'low' | 'normal' | 'high'
  parentTaskId: string | null
  createdAt: number
  updatedAt: number
  /** Latest submitted acceptance content, used by the owner to locate the Agent's review reply. */
  review?: BotGroupTaskReview
  /** Most recent owner review question and the assignee's decision report. */
  followUp?: BotGroupTaskFollowUp
  completedAt?: number
  stoppedAt?: number
  failure?: BotGroupTaskFailure
}

export type BotGroupAnnouncementAttachment = {
  id: string
  name: string
  mime: string
  bytes: number
  kind: 'image' | 'archive' | 'document' | 'other'
  dataBase64: string
  /** Absolute path of the readable announcement attachment, when persisted on the host. */
  storedPath?: string
}
export type BotGroupAnnouncement = {
  groupId: string
  version: number
  title: string
  text: string
  attachments: BotGroupAnnouncementAttachment[]
  publishedAt: number
}
export type BotGroupAnnouncementRead = {
  groupId: string
  botId: string
  version: number
  acknowledgedAt: number
}
export type BotGroupTaskPatch = Partial<
  Pick<
    BotGroupTask,
    | 'title'
    | 'description'
    | 'status'
    | 'assigneeBotId'
    | 'progress'
    | 'weight'
    | 'priority'
    | 'parentTaskId'
    | 'followUp'
    | 'review'
  >
>
export type BotPublicCard = {
  botId: string
  specialties: string
  responsibilities: string
  avoid: string
  skills: string[]
  workDirectories: string[]
  updatedAt: number
}
export type BotPublicCardDelivery = { botId: string; cardsHash: string; deliveredAt: number }
/** Owner-authored reusable prompt visible read-only to every member of one group. */
export type BotGroupPromptTemplate = {
  id: string
  groupId: string
  revision: number
  title: string
  content: string
  tags: string[]
  pinned: boolean
  createdAt: number
  updatedAt: number
}
export type BotGroupCollaborationSnapshot = {
  groupId: string
  announcement: BotGroupAnnouncement | null
  reads: BotGroupAnnouncementRead[]
  tasks: BotGroupTask[]
  templates: BotGroupPromptTemplate[]
  cards: BotPublicCard[]
  cardDeliveries: BotPublicCardDelivery[]
  totalProgress: number
  updatedAt: number
}

const GroupId = lazyZodSchema(() => z.object({ groupId: z.string().min(1) }))
const Attachment = lazyZodSchema(() =>
  z.object({
    name: z.string().min(1).max(255),
    mime: z.string().max(160),
    bytes: z.number().int().nonnegative(),
    dataBase64: z.string().max(16_000_000)
  })
)
export const BotGroupCollaborationWait = lazyZodSchema(() =>
  GroupId.extend({
    since: z.number().int().nonnegative(),
    timeoutMs: z.number().int().min(0).max(15000).optional()
  })
)
export const BotGroupCollaborationRead = lazyZodSchema(() => GroupId)
export const BotGroupAnnouncementPublish = lazyZodSchema(() =>
  GroupId.extend({
    expectedVersion: z.number().int().nonnegative(),
    title: z.string().max(200),
    text: z.string().max(30000),
    attachments: z.array(Attachment).max(8)
  })
)
export const BotGroupAnnouncementAck = lazyZodSchema(() =>
  GroupId.extend({ botId: z.string().min(1), version: z.number().int().positive() })
)
const TaskId = lazyZodSchema(() => GroupId.extend({ taskId: z.string().min(1) }))
const TaskPatch = lazyZodSchema(() =>
  z.object({
    title: z.string().min(1).max(200).optional(),
    description: z.string().max(10000).optional(),
    status: z
      .enum([
        'pending',
        'claimed',
        'in_progress',
        'blocked',
        'review',
        'done',
        'stopped',
        'failed',
        'canceled'
      ])
      .optional(),
    assigneeBotId: z.string().min(1).nullable().optional(),
    progress: z.number().min(0).max(100).optional(),
    weight: z.number().min(0.1).max(100).optional(),
    priority: z.enum(['low', 'normal', 'high']).optional(),
    parentTaskId: z.string().min(1).nullable().optional(),
    failure: z
      .object({
        message: z.string().trim().min(1).max(10_000),
        solution: z.string().trim().min(1).max(10_000),
        reportedAt: z.number()
      })
      .optional()
  })
)
export const BotGroupTaskCreate = lazyZodSchema(() =>
  GroupId.extend({
    title: z.string().min(1).max(200),
    description: z.string().max(10000).optional(),
    assigneeBotId: z.string().min(1).nullable().optional(),
    parentTaskId: z.string().min(1).nullable().optional(),
    progressMode: z.enum(['manual', 'rollup']).optional(),
    weight: z.number().min(0.1).max(100).optional(),
    priority: z.enum(['low', 'normal', 'high']).optional()
  })
)
export const BotGroupTaskUpdate = lazyZodSchema(() =>
  TaskId.extend({ expectedRevision: z.number().int().positive(), patch: TaskPatch })
)
/** Owner asks the assigned Agent a follow-up question instead of accepting a review task. */
export const BotGroupTaskFollowUpAsk = lazyZodSchema(() =>
  TaskId.extend({
    expectedRevision: z.number().int().positive(),
    question: z.string().trim().min(1).max(10_000)
  })
)
/** Assignee reports its decision after discussing the follow-up with the owner. */
export const BotGroupBotTaskFollowUpDecision = lazyZodSchema(() =>
  z.object({
    callerSessionId: z.string().min(1).optional(),
    botId: z.string().min(1).optional(),
    taskId: z.string().min(1),
    expectedRevision: z.number().int().positive(),
    decision: z.string().trim().min(1).max(20_000)
  })
)
export const BotGroupBotTaskList = lazyZodSchema(() =>
  z.object({ callerSessionId: z.string().min(1).optional(), botId: z.string().min(1).optional() })
)
/** Lead/assignee-authenticated subtask creation under a task assigned to the calling Bot. */
export const BotGroupBotTaskCreate = lazyZodSchema(() =>
  z.object({
    callerSessionId: z.string().min(1).optional(),
    botId: z.string().min(1).optional(),
    parentTaskId: z.string().min(1),
    title: z.string().min(1).max(200),
    description: z.string().max(10000).optional(),
    assigneeBotId: z.string().min(1).nullable().optional(),
    weight: z.number().min(0.1).max(100).optional(),
    priority: z.enum(['low', 'normal', 'high']).optional()
  })
)
export const BotGroupBotTaskClaim = lazyZodSchema(() =>
  z.object({
    callerSessionId: z.string().min(1).optional(),
    taskId: z.string().min(1),
    expectedRevision: z.number().int().positive()
  })
)
export const BotGroupBotTaskUpdate = lazyZodSchema(() =>
  BotGroupBotTaskClaim.extend({
    patch: TaskPatch,
    /** Full Markdown delivery and verification report shown as the visible review submission. */
    delivery: z.string().trim().min(1).max(60_000).optional(),
    /** When patch.status is failed: what went wrong and how to recover. Both are required together. */
    error: z.string().trim().min(1).max(10_000).optional(),
    solution: z.string().trim().min(1).max(10_000).optional(),
    /** Files, directories or URLs the owner can inspect alongside the acceptance report. */
    artifacts: z
      .array(
        z.object({
          path: z.string().trim().min(1).max(4096),
          kind: z.enum(['file', 'directory', 'url', 'missing']).optional()
        })
      )
      .max(50)
      .optional()
  })
)
export const BotGroupTaskDelete = lazyZodSchema(() =>
  TaskId.extend({ expectedRevision: z.number().int().positive() })
)
export const BotGroupTaskStop = lazyZodSchema(() =>
  TaskId.extend({ expectedRevision: z.number().int().positive() })
)

export const BotPublicCardSave = lazyZodSchema(() =>
  z.object({
    botId: z.string().min(1),
    specialties: z.string().max(2000),
    responsibilities: z.string().max(4000),
    avoid: z.string().max(4000),
    skills: z.array(z.string().max(200)).max(30),
    workDirectories: z.array(z.string().max(1000)).max(20)
  })
)
export const BotGroupCardsMarkDelivered = lazyZodSchema(() =>
  GroupId.extend({
    botIds: z.array(z.string().min(1)).min(1).max(32),
    cardsHash: z.string().min(1).max(128)
  })
)
const PromptTemplateFields = {
  title: z.string().trim().min(1).max(60),
  content: z.string().trim().min(1).max(8000),
  tags: z.array(z.string().trim().min(1).max(16)).max(5),
  pinned: z.boolean()
}
/** Owner-only upsert. New templates omit templateId/expectedRevision; edits must carry both. */
export const BotGroupPromptTemplateSave = lazyZodSchema(() =>
  GroupId.extend({
    templateId: z.string().min(1).max(100).optional(),
    expectedRevision: z.number().int().positive().optional(),
    ...PromptTemplateFields
  })
)
export const BotGroupPromptTemplateDelete = lazyZodSchema(() =>
  GroupId.extend({
    templateId: z.string().min(1).max(100),
    expectedRevision: z.number().int().positive()
  })
)
/** Bot-authenticated, read-only listing scoped to the calling member's own group. */
export const BotGroupBotTemplateList = lazyZodSchema(() =>
  z.object({ callerSessionId: z.string().min(1).optional(), botId: z.string().min(1).optional() })
)

export const BotGroupBotAnnouncementAck = lazyZodSchema(() =>
  z.object({ callerSessionId: z.string().min(1).optional(), version: z.number().int().positive() })
)
