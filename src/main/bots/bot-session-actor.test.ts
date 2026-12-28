import { expect, it } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import type { BotGroup } from '../../shared/bots/groups/bot-group'
import { resolveBotSessionActor } from './bot-session-actor'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'

const bot = (id: string, folder: string, workspace: string) =>
  ({ id: id, name: id, folder, folderWorkspaceId: workspace, agent: 'dsh' }) as Bot
it('keeps legacy Bot Home records on botId and resolves a group seat to its private home and seat owner key', () => {
  const shared = bot('ds', 'dsbot', 'home-ds')
  const group = {
    id: 'g1',
    folder: 'group-a',
    folderWorkspaceId: 'group-ws',
    members: [
      {
        botId: 'ds',
        sessionId: 'seat-session',
        seatHome: { seatId: 'seat-uuid', folder: 'group-seat-x-ds', folderWorkspaceId: 'seat-ws' }
      }
    ],
    threads: []
  } as unknown as BotGroup
  const legacy = resolveBotSessionActor({
    bots: [shared],
    groups: [group],
    workspaceId: folderWorkspaceKey('home-ds'),
    sessionId: 'home-chat'
  })
  expect(legacy).toMatchObject({
    memoryOwnerKey: 'ds',
    seatId: null,
    home: { folder: 'dsbot', folderWorkspaceId: 'home-ds' }
  })
  const seat = resolveBotSessionActor({
    bots: [shared],
    groups: [group],
    workspaceId: folderWorkspaceKey('seat-ws'),
    sessionId: 'seat-session'
  })
  expect(seat).toMatchObject({
    bot: { id: 'ds', folder: 'group-seat-x-ds', folderWorkspaceId: 'seat-ws' },
    memoryOwnerKey: 'seat:seat-uuid',
    seatId: 'seat-uuid',
    groupId: 'g1'
  })
  // Workspace alone or seatId alone never grants access when the native session differs.
  expect(
    resolveBotSessionActor({
      bots: [shared],
      groups: [group],
      workspaceId: 'seat-ws',
      sessionId: 'other-session'
    })
  ).toBeNull()
  expect(
    resolveBotSessionActor({
      bots: [shared],
      groups: [group],
      workspaceId: folderWorkspaceKey('group-ws'),
      sessionId: 'seat-session'
    })
  ).toBeNull()
})
