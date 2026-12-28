// A bot's work record over RPC: `orca bot work list`, and `forget` when its owner starts fresh.
import type { BotWorkListResult } from '../../../../../../shared/bots/work/bot-work-list'
import type { Bot } from '../../../../../../shared/bot-types'
import { BotWorkForget, BotWorkList } from '../../../../../../shared/rpc-contract/bots-work-params'
import { botOfSession } from '../../../../../bots/chats/bot-session-tabs'
import {
  appendBotGroupTaskDecisionReport,
  appendBotGroupTaskReport,
  appendBotGroupTaskReviewReport,
  botGroupTaskReviewReportKey
} from '../../../../../bots/bot-group-task-report'
import { handOffGroupMentions } from '../../../../../bots/groups/bot-group-mention-handoffs'
import { runtimeBotGroups } from '../../../../../bots/groups/bot-group-runtime'
import {
  BotGroupBotAnnouncementAck,
  BotGroupBotTaskList,
  BotGroupBotTaskCreate,
  BotGroupBotTemplateList,
  BotGroupBotTaskClaim,
  BotGroupBotTaskUpdate,
  BotGroupBotTaskFollowUpDecision
} from '../../../../../../shared/bots/bot-group-collaboration'
import {
  acknowledgeAnnouncement,
  atomicClaimTask,
  createBotSubtask,
  readCollaboration,
  recordTaskFollowUpDecision,
  updateTask
} from '../../bot-group-collaboration'
import { defineMethod, InvalidArgumentError, type RpcContext } from '../../../core'

/** A session id names a chat only on its own host, so a paired client's claim names none. */
function callerOf(callerSessionId: string | undefined, context: RpcContext): string | undefined {
  return context.pairedDeviceId === undefined ? callerSessionId : undefined
}

/** The named bot, else the one whose chat runs the command. A bot acts only on its own work; --bot
 *  is for its owner's own terminal. */
function botOf(params: { botId?: string; callerSessionId?: string }, context: RpcContext): Bot {
  const { runtime } = context
  const caller = callerOf(params.callerSessionId, context)
  const callerBot = caller ? botOfSession(runtime.bots, caller) : null
  if (callerBot && params.botId && params.botId !== callerBot.id) {
    throw new InvalidArgumentError('A bot can reach only its own work.')
  }
  const bot = params.botId
    ? runtime.bots.list().find((entry) => entry.id === params.botId)
    : callerBot
  if (!bot) {
    throw new InvalidArgumentError('Name the bot with --bot, or run this from the bot’s chat.')
  }
  return bot
}

export const BOT_WORK_METHODS = [
  defineMethod({
    name: 'bots.work.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotWorkList,
    handler: async (params, context): Promise<BotWorkListResult> => {
      context.runtime.bots.assertEnabled()
      const bot = botOf(params, context)
      return { items: await context.runtime.botWork.list(bot.id), botName: bot.name }
    }
  }),
  defineMethod({
    name: 'bots.work.forget',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotWorkForget,
    handler: async (params, context) => {
      context.runtime.bots.assertEnabled()
      const caller = callerOf(params.callerSessionId, context)
      const botId = caller ? botOfSession(context.runtime.bots, caller)?.id : undefined
      return { forgotten: caller ? await context.runtime.botWork.forget(caller, botId) : false }
    }
  }),
  defineMethod({
    name: 'bots.tasks.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotGroupBotTaskList,
    handler: async (params, context) => {
      const caller = callerOf(params.callerSessionId, context)
      if (!caller)
        throw new InvalidArgumentError(
          'Task pool commands must run from a collaboration group member session.'
        )
      const bot = botOf(params, context)
      const room = runtimeBotGroups(context.runtime).store.memberOf(caller)
      if (!room || room.member.botId !== bot.id)
        throw new InvalidArgumentError('This session is not a member of that Bot group.')
      const snapshot = readCollaboration(context.runtime, room.group.id)
      return { groupId: room.group.id, botId: bot.id, botName: bot.name, tasks: snapshot.tasks }
    }
  }),
  defineMethod({
    name: 'bots.tasks.create',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotGroupBotTaskCreate,
    handler: async (params, context) => {
      const caller = callerOf(params.callerSessionId, context)
      if (!caller)
        throw new InvalidArgumentError(
          'Subtask creation must run from a collaboration group member session.'
        )
      const bot = botOf({ callerSessionId: params.callerSessionId }, context)
      const groups = runtimeBotGroups(context.runtime)
      const room = groups.store.memberOf(caller)
      if (!room || room.member.botId !== bot.id)
        throw new InvalidArgumentError('This session is not a member of that Bot group.')
      const created = createBotSubtask(
        context.runtime,
        room.group.id,
        bot.id,
        room.group.members.map((member) => member.botId),
        params
      )
      const assignee = created.task.assigneeBotId
        ? groups.runtime.bots.list().find((entry) => entry.id === created.task.assigneeBotId)
        : null
      appendBotGroupTaskReport({
        groups,
        group: room.group,
        bot,
        sessionId: room.member.sessionId,
        task: created.task,
        kind: 'assigned',
        assigneeName: assignee?.name ?? null
      })
      return created
    }
  }),
  defineMethod({
    name: 'bots.tasks.claim',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotGroupBotTaskClaim,
    handler: async (params, context) => {
      const caller = callerOf(params.callerSessionId, context)
      if (!caller)
        throw new InvalidArgumentError(
          'Task pool commands must run from a collaboration group member session.'
        )
      const bot = botOf({ callerSessionId: params.callerSessionId }, context)
      const groups = runtimeBotGroups(context.runtime)
      const room = groups.store.memberOf(caller)
      if (!room || room.member.botId !== bot.id)
        throw new InvalidArgumentError('This session is not a member of that Bot group.')
      const snapshot = atomicClaimTask(
        context.runtime,
        room.group.id,
        bot.id,
        params.taskId,
        params.expectedRevision
      )
      const claimed = snapshot.tasks.find((task) => task.id === params.taskId)
      if (claimed) {
        appendBotGroupTaskReport({
          groups,
          group: room.group,
          bot,
          sessionId: room.member.sessionId,
          task: claimed,
          kind: 'progress'
        })
      }
      return { snapshot }
    }
  }),
  defineMethod({
    name: 'bots.tasks.update',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotGroupBotTaskUpdate,
    handler: async (params, context) => {
      const caller = callerOf(params.callerSessionId, context)
      if (!caller)
        throw new InvalidArgumentError(
          'Task pool commands must run from a collaboration group member session.'
        )
      const bot = botOf({ callerSessionId: params.callerSessionId }, context)
      const groups = runtimeBotGroups(context.runtime)
      const room = groups.store.memberOf(caller)
      if (!room || room.member.botId !== bot.id)
        throw new InvalidArgumentError('This session is not a member of that Bot group.')
      const before = readCollaboration(context.runtime, room.group.id)
      const task = before.tasks.find((value) => value.id === params.taskId)
      if (!task || task.assigneeBotId !== bot.id)
        throw new InvalidArgumentError(
          'A Bot may update only tasks assigned to itself in its own group.'
        )
      const allowed = new Set(['status', 'progress'])
      if (Object.keys(params.patch).some((key) => !allowed.has(key)))
        throw new InvalidArgumentError(
          'Bots may update only their task status and progress; owners edit assignment and description.'
        )
      if (params.patch.status === 'done')
        throw new InvalidArgumentError(
          'Bots submit completed work as review; only the owner can accept it.'
        )
      const failureMessage = params.error?.trim()
      const failureSolution = params.solution?.trim()
      if (params.patch.status === 'failed' && (!failureMessage || !failureSolution))
        throw new InvalidArgumentError(
          'Report failed with both error (what went wrong) and solution (how to recover).'
        )
      if ((failureMessage || failureSolution) && params.patch.status !== 'failed')
        throw new InvalidArgumentError(
          'error and solution are only accepted together with status failed.'
        )
      const delivery = params.delivery?.trim()
      const artifacts = params.artifacts ?? []
      const becomesReview = (params.patch.status ?? task.status) === 'review'
      if ((delivery || artifacts.length > 0) && !becomesReview)
        throw new InvalidArgumentError(
          'Pass delivery and artifacts with status review, so the owner has acceptance content to inspect.'
        )
      const nextRevision = task.revision + 1
      const reviewKey = becomesReview
        ? delivery
          ? botGroupTaskReviewReportKey(params.taskId, nextRevision)
          : `task-report:progress:${params.taskId}:${nextRevision}`
        : undefined
      const patch: Parameters<typeof updateTask>[1]['patch'] = {
        ...params.patch,
        ...(failureMessage && failureSolution
          ? {
              failure: {
                message: failureMessage,
                solution: failureSolution,
                reportedAt: Date.now()
              }
            }
          : {}),
        ...(reviewKey
          ? {
              review: {
                messageId: reviewKey,
                operationId: reviewKey,
                summary: delivery ?? '',
                ...(artifacts.length > 0 ? { artifacts } : {}),
                submittedAt: Date.now()
              }
            }
          : {})
      }
      const snapshot = updateTask(context.runtime, {
        groupId: room.group.id,
        taskId: params.taskId,
        expectedRevision: params.expectedRevision,
        patch
      })
      const updated = snapshot.tasks.find((task) => task.id === params.taskId)
      if (updated) {
        if (delivery && reviewKey) {
          appendBotGroupTaskReviewReport({
            groups,
            group: room.group,
            bot,
            sessionId: room.member.sessionId,
            task: updated,
            delivery,
            artifacts
          })
        } else {
          appendBotGroupTaskReport({
            groups,
            group: room.group,
            bot,
            sessionId: room.member.sessionId,
            task: updated,
            kind: 'progress'
          })
        }
      }
      return { snapshot }
    }
  }),
  defineMethod({
    name: 'bots.tasks.followUp',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotGroupBotTaskFollowUpDecision,
    handler: async (params, context) => {
      const caller = callerOf(params.callerSessionId, context)
      if (!caller)
        throw new InvalidArgumentError(
          'Task pool commands must run from a collaboration group member session.'
        )
      const bot = botOf({ callerSessionId: params.callerSessionId }, context)
      const groups = runtimeBotGroups(context.runtime)
      const room = groups.store.memberOf(caller)
      if (!room || room.member.botId !== bot.id)
        throw new InvalidArgumentError('This session is not a member of that Bot group.')
      const current = readCollaboration(context.runtime, room.group.id)
      const task = current.tasks.find((entry) => entry.id === params.taskId)
      if (!task || task.assigneeBotId !== bot.id)
        throw new InvalidArgumentError(
          'A Bot may report a decision only for a task assigned to itself in its own group.'
        )
      const recorded = recordTaskFollowUpDecision(context.runtime, {
        ...params,
        groupId: room.group.id
      })
      const lead = recorded.leadBotId
        ? groups.runtime.bots.list().find((entry) => entry.id === recorded.leadBotId)
        : undefined
      const message = appendBotGroupTaskDecisionReport({
        groups,
        group: room.group,
        bot,
        sessionId: room.member.sessionId,
        task: recorded.task,
        question: recorded.question,
        decision: params.decision,
        leadName: lead?.name ?? null
      })
      const reportTurn = message.turns[0]
      if (reportTurn) {
        await handOffGroupMentions(
          groups,
          message,
          reportTurn,
          { full: message.text, text: message.text },
          () => true
        )
      }
      return { snapshot: recorded.snapshot, task: recorded.task }
    }
  }),
  defineMethod({
    name: 'bots.peerCards.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotGroupBotTaskList,
    handler: async (params, context) => {
      const caller = callerOf(params.callerSessionId, context)
      if (!caller)
        throw new InvalidArgumentError(
          'Collaboration card lookup must run from a group member session.'
        )
      const bot = botOf({ callerSessionId: params.callerSessionId }, context)
      const room = runtimeBotGroups(context.runtime).store.memberOf(caller)
      if (!room || room.member.botId !== bot.id)
        throw new InvalidArgumentError('This session is not a member of that Bot group.')
      const ids = new Set(room.group.members.map((member) => member.botId))
      return {
        cards: readCollaboration(context.runtime, room.group.id).cards.filter((card) =>
          ids.has(card.botId)
        )
      }
    }
  }),
  defineMethod({
    name: 'bots.groupTemplates.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotGroupBotTemplateList,
    handler: async (params, context) => {
      const caller = callerOf(params.callerSessionId, context)
      if (!caller)
        throw new InvalidArgumentError(
          'Group template lookup must run from a group member session.'
        )
      const bot = botOf({ callerSessionId: params.callerSessionId }, context)
      const room = runtimeBotGroups(context.runtime).store.memberOf(caller)
      if (!room || room.member.botId !== bot.id)
        throw new InvalidArgumentError('This session is not a member of that Bot group.')
      return {
        groupId: room.group.id,
        botId: bot.id,
        botName: bot.name,
        templates: readCollaboration(context.runtime, room.group.id).templates
      }
    }
  }),
  defineMethod({
    name: 'bots.announcements.ack',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'refused', teammate: 'refused' },
    params: BotGroupBotAnnouncementAck,
    handler: async (params, context) => {
      const caller = callerOf(params.callerSessionId, context)
      if (!caller)
        throw new InvalidArgumentError(
          'Announcement acknowledgement must run from a collaboration group member session.'
        )
      const bot = botOf({ callerSessionId: params.callerSessionId }, context)
      const room = runtimeBotGroups(context.runtime).store.memberOf(caller)
      if (!room || room.member.botId !== bot.id)
        throw new InvalidArgumentError('This session is not a member of that Bot group.')
      const read = acknowledgeAnnouncement(context.runtime, {
        groupId: room.group.id,
        botId: bot.id,
        version: params.version
      })
      return { acknowledged: true, version: read.version }
    }
  })
]
