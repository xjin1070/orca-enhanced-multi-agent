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
} from '../../../../shared/bots/bot-group'
import { discoverStoredBotGroups } from '../../../bots/bot-group-runtime-registry'
import { loadBotSubsystems } from '../../construction/bot-subsystems-slot'
import type { OrcaRuntimeService } from '../../orca-runtime'
import { defineMethod, type RpcContext } from '../core'
import { join } from 'node:path'
import { getAppEnvironment } from '../../../../shared/app-lifecycle/app-environment'
import {
  BotGroupAnnouncementPublish,
  BotGroupAnnouncementAck,
  BotGroupCollaborationRead,
  BotGroupCollaborationWait,
  BotGroupTaskCreate,
  BotGroupTaskUpdate,
  BotGroupTaskStop,
  BotGroupTaskDelete,
  BotPublicCardSave,
  BotGroupCardsMarkDelivered,
  BotGroupPromptTemplateSave,
  BotGroupPromptTemplateDelete
} from '../../../../shared/bots/bot-group-collaboration'
import {
  waitCollaboration,
  readCollaboration,
  publishAnnouncement,
  acknowledgeAnnouncement,
  createTask,
  updateTask,
  stopTask,
  deleteTask,
  savePublicCard,
  markCardsDelivered,
  savePromptTemplate,
  deletePromptTemplate
} from './bot-group-collaboration'

async function botGroups(runtime: OrcaRuntimeService) {
  return (await loadBotSubsystems()).runtimeBotGroups(runtime)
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
    params: BotGroupCreate,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      assertRemoteRosterCaller(context, params.remoteBots)
      const groups = await botGroups(context.runtime)
      return {
        group: await groups.create(params, {
          openTab: opensRoomTabOnHost(context, params.openTab)
        })
      }
    }
  }),
  defineMethod({
    name: 'bots.groups.update',
    permission: 'workspace',
    share: 'not-shared',
    params: BotGroupUpdate,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      assertRemoteRosterCaller(context, params.remoteBots)
      const groups = await botGroups(context.runtime)
      return { group: await groups.update(params) }
    }
  }),
  defineMethod({
    name: 'bots.groups.reorder',
    permission: 'workspace',
    share: 'not-shared',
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
    name: 'bots.groups.tasks.stop',
    permission: 'workspace',
    share: 'not-shared',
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
    name: 'bots.groups.delete',
    permission: 'workspace',
    share: 'not-shared',
    params: BotGroupDelete,
    handler: async (params, context) => {
      assertBotGroupOwner(context)
      const groups = await botGroups(context.runtime)
      await groups.delete(params.groupId)
      return { deleted: true }
    }
  })
]
