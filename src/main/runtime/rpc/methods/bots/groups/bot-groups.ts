import {
  BotGroupCreate,
  BotGroupRead,
  BotGroupTurnRows,
  BotGroupSend,
  BotGroupUpdate,
  BotGroupStop,
  BotGroupDelete,
  BotGroupNewThread,
  BotGroupRenameThread,
  BotGroupReorder
} from '../../../../../../shared/bots/groups/bot-group'
import {
  BotGroupMemberPause,
  BotGroupMailDrill,
  BotGroupSeatMigrationExecute,
  BotGroupTeamContextOriginals,
  BotGroupSeatMigrationPlanRequest
} from '../../../../../../shared/bots/groups/bot-group-command-schemas'
import {
  migrateBotGroupSeatsInRuntime,
  planRuntimeBotGroupSeatMigration
} from '../../../../../bots/bot-group-seat-migration-runtime'
import { discoverStoredBotGroups } from '../../../../../bots/groups/bot-group-runtime-registry'
import { setBotGroupMemberPaused } from '../../../../../bots/bot-group-member-pause'
import { loadBotSubsystems } from '../../../../construction/bot-subsystems-slot'
import { loadOrchestrationDbClass } from '../../../../orchestration/db/orchestration-db-class'
import { readTeamContextOriginalsPage } from '../../../../orchestration/db/bot-groups/team-events-db'
import type { OrcaRuntimeService } from '../../../../orca-runtime'
import { defineMethod, type RpcContext } from '../../../core'
import { rememberClientWrite } from '../../client-writes/client-write-answers'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { getAppEnvironment } from '../../../../../../shared/app-lifecycle/app-environment'
import {
  BotGroupAnnouncementPublish,
  BotGroupAnnouncementAck,
  BotGroupCollaborationRead,
  BotGroupCollaborationWait,
  BotGroupTaskCreate,
  BotGroupTaskUpdate,
  BotGroupTaskStop,
  BotGroupTaskDelete,
  BotGroupTaskFollowUpAsk,
  BotPublicCardSave,
  BotGroupCardsMarkDelivered,
  BotGroupPromptTemplateSave,
  BotGroupPromptTemplateDelete
} from '../../../../../../shared/bots/bot-group-collaboration'
import {
  waitCollaboration,
  readCollaboration,
  publishAnnouncement,
  acknowledgeAnnouncement,
  createTask,
  updateTask,
  stopTask,
  deleteTask,
  askTaskFollowUp,
  savePublicCard,
  markCardsDelivered,
  savePromptTemplate,
  deletePromptTemplate
} from '../../bot-group-collaboration'

async function botGroups(runtime: OrcaRuntimeService) {
  // Room storage may create the orchestration DB synchronously.
  const [bots] = await Promise.all([loadBotSubsystems(), loadOrchestrationDbClass()])
  return bots.runtimeBotGroups(runtime)
}

/** Rooms are run by their human owner, on the desktop or a paired device. */
export function assertBotGroupOwner(context: Pick<RpcContext, 'caller'>): void {
  if (context.caller?.kind === 'desktop' || context.caller?.kind === 'paired-device') {
    return
  }
  throw new Error(
    'Use the group chat as its human owner. Bots use the explicit question or handoff action.'
  )
}

/** Bots on other computers join or leave only from this computer's own window. */
function assertRemoteRosterCaller(
  context: Pick<RpcContext, 'caller' | 'runtime'>,
  remoteBots: readonly unknown[] | undefined
): void {
  if (remoteBots !== undefined && context.caller?.kind !== 'desktop') {
    throw new Error(
      `To add or remove bots from other computers, use ${context.runtime.readMachineName()}.`
    )
  }
}

/** Paired callers without a desktop tab bar (phones, relayed phones) open the room tab on the host. */
function opensRoomTabOnHost(
  context: Pick<RpcContext, 'caller'>,
  requested: boolean | undefined
): boolean {
  return requested ?? context.caller?.kind === 'paired-device'
}

export const BOT_GROUP_METHODS = [
  defineMethod({
    name: 'bots.groups.list',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: null,
    handler: async (_params, { runtime }) => {
      const groups = runtime.bots.enabled() ? await discoverStoredBotGroups(runtime) : null
      return { groups: groups?.store.listing() ?? [] }
    }
  }),
  defineMethod({
    name: 'bots.groups.create',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupCreate,
    handler: ({ clientWriteId, ...params }, context) =>
      rememberClientWrite('bots.groups.create', clientWriteId, context, async () => {
        assertBotGroupOwner(context)
        assertRemoteRosterCaller(context, params.remoteBots)
        const groups = await botGroups(context.runtime)
        return {
          group: await groups.create(params, {
            openTab: opensRoomTabOnHost(context, params.openTab)
          })
        }
      })
  }),
  defineMethod({
    name: 'bots.groups.update',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupUpdate,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      assertRemoteRosterCaller(context, params.remoteBots)
      const groups = await botGroups(context.runtime)
      return { group: await groups.update(params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.members.pause',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupMemberPause,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      return { group: await setBotGroupMemberPaused(groups, params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.reorder',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupReorder,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      groups.store.get(params.groupId)
      groups.store.setSidebarOrder(params.groupId, params.sidebarOrder)
      groups.changed()
      return { ok: true }
    }
  }),
  defineMethod({
    name: 'bots.groups.read',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupRead,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      return groups.read(params)
    }
  }),
  defineMethod({
    name: 'bots.groups.turnRows',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupTurnRows,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      return {
        items: await groups.turnRows(params, context.signal)
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.send',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupSend,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      const groups = await botGroups(context.runtime)
      return {
        message: await groups.send(params, {
          local: context.caller?.kind === 'desktop'
        })
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.stop',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupStop,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      const groups = await botGroups(context.runtime)
      return {
        results: await groups.stop(params.groupId, params.botId, params.threadId)
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.newThread',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupNewThread,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      return groups.newThread(params.groupId, {
        openTab: opensRoomTabOnHost(context, params.openTab)
      })
    }
  }),
  defineMethod({
    name: 'bots.groups.renameThread',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupRenameThread,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      return { group: await groups.renameThread(params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.collaboration.read',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupCollaborationRead,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      groups.store.get(params.groupId)
      return readCollaboration(context.runtime, params.groupId)
    }
  }),
  defineMethod({
    name: 'bots.groups.collaboration.wait',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupCollaborationWait,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      groups.store.get(params.groupId)
      return waitCollaboration(
        context.runtime,
        params.groupId,
        params.since,
        params.timeoutMs ?? 10000
      )
    }
  }),
  defineMethod({
    name: 'bots.cards.save',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotPublicCardSave,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      if (!context.runtime.bots.list().some((bot) => bot.id === params.botId))
        throw new Error('Bot does not exist on this host.')
      return { card: savePublicCard(context.runtime, params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.cards.delivered',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupCardsMarkDelivered,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      groups.store.get(params.groupId)
      markCardsDelivered(context.runtime, params.groupId, params.botIds, params.cardsHash)
      return { delivered: params.botIds.length }
    }
  }),
  defineMethod({
    name: 'bots.groups.announcement.publish',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupAnnouncementPublish,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      groups.store.get(params.groupId)
      return {
        snapshot: {
          ...readCollaboration(context.runtime, params.groupId),
          announcement: publishAnnouncement(
            context.runtime,
            params,
            join(getAppEnvironment().getPath('userData'), 'group-announcement-files')
          )
        }
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.announcement.ack',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupAnnouncementAck,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      groups.store.get(params.groupId)
      acknowledgeAnnouncement(context.runtime, params)
      return readCollaboration(context.runtime, params.groupId)
    }
  }),
  defineMethod({
    name: 'bots.groups.tasks.delete',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupTaskDelete,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      groups.store.get(params.groupId)
      return { snapshot: deleteTask(context.runtime, params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.templates.save',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupPromptTemplateSave,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      groups.store.get(params.groupId)
      return { snapshot: savePromptTemplate(context.runtime, params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.templates.delete',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupPromptTemplateDelete,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      groups.store.get(params.groupId)
      return { snapshot: deletePromptTemplate(context.runtime, params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.tasks.create',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupTaskCreate,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      groups.store.get(params.groupId)
      const snapshot = createTask(context.runtime, params)
      return { snapshot, task: snapshot.tasks.at(-1) }
    }
  }),
  defineMethod({
    name: 'bots.groups.tasks.update',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupTaskUpdate,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      groups.store.get(params.groupId)
      return { snapshot: updateTask(context.runtime, params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.tasks.followUp',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupTaskFollowUpAsk,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      const group = groups.store.get(params.groupId)
      const asked = askTaskFollowUp(context.runtime, params)
      const assignee = context.runtime.bots
        .list()
        .find((bot) => bot.id === asked.task.assigneeBotId)
      if (!assignee) throw new Error('任务负责人不存在，无法追加询问。')
      const text = [
        `@${assignee.name} 〔验收追加询问〕`,
        `用户对任务「${asked.task.title}」提出追加询问：`,
        asked.task.followUp?.question ?? params.question,
        '',
        '请你与用户讨论并自主做出决策。需要补充信息时直接在群里回复用户；形成决策后运行：',
        `orca bot task follow-up --task ${asked.task.id} --revision <从 orca bot tasks 读取的最新 revision> --decision "你的决策与理由"`,
        '系统会把决策自动上报给主 Agent 并触发后续跟进。不要直接将任务标记为 done。'
      ].join('\n')
      const message = await groups.send({
        groupId: group.id,
        revision: group.revision,
        messageId: randomUUID(),
        text
      })
      return { snapshot: asked.snapshot, message }
    }
  }),
  defineMethod({
    name: 'bots.groups.tasks.stop',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupTaskStop,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      groups.store.get(params.groupId)
      const snapshot = await stopTask(
        context.runtime,
        (groupId, botId) => groups.stop(groupId, botId),
        params
      )
      return { snapshot }
    }
  }),
  defineMethod({
    name: 'bots.groups.migration.plan',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupSeatMigrationPlanRequest,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      if (context.caller?.kind !== 'desktop') {
        throw new Error('Seat migration planning is only available from the owner desktop.')
      }
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      const plan = await planRuntimeBotGroupSeatMigration(groups, {
        groupId: params.groupId,
        memoryPolicy: params.memoryPolicy,
        backupPath: params.backupPath
      })
      return { plan }
    }
  }),
  defineMethod({
    name: 'bots.groups.migration.execute',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupSeatMigrationExecute,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      if (context.caller?.kind !== 'desktop') {
        throw new Error('Seat migration execution is only available from the owner desktop.')
      }
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      return { group: await migrateBotGroupSeatsInRuntime(groups, params.plan) }
    }
  }),
  defineMethod({
    name: 'bots.groups.mailDrill',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupMailDrill,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      if (context.caller?.kind !== 'desktop') throw new Error('mail drill is desktop only')
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      const { deliverTeamMailDrill } = await import('../../../../../bots/bot-group-mail-drill')
      return { drill: await deliverTeamMailDrill(groups, params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.teamContext.originals',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupTeamContextOriginals,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      context.runtime.bots.assertEnabled()
      const groups = await botGroups(context.runtime)
      const page = readTeamContextOriginalsPage.call(groups.db, params)
      return { page }
    }
  }),
  defineMethod({
    name: 'bots.groups.delete',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotGroupDelete,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      const groups = await botGroups(context.runtime)
      await groups.delete(params.groupId)
      return { deleted: true }
    }
  })
]
