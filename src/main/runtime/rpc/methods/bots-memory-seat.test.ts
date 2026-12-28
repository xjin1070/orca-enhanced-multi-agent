import { expect, it } from 'vitest'
import { seatMemoryOf } from './bots/soul-memory/bots-memory'
import { botHomeFolder } from '../../../bots/workspaces/bot-home'

it('resolves memory forget only for the matching seat session and Bot', () => {
  const group = {
    id: 'g',
    members: [
      {
        botId: 'ds',
        sessionId: 'seat-session',
        seatHome: { seatId: 'stable-uuid', folder: 'group-seat-x-ds', folderWorkspaceId: 'ws' }
      }
    ],
    threads: []
  } as never
  const runtime = {
    getExistingOrchestrationDbForReceipts: () => ({ listBotGroups: () => [group] })
  }
  expect(seatMemoryOf(runtime, 'ds', 'seat-session')).toEqual({
    ownerKey: 'seat:stable-uuid',
    folder: botHomeFolder({ folder: 'group-seat-x-ds' })
  })
  expect(seatMemoryOf(runtime, 'other-bot', 'seat-session')).toBeNull()
  expect(seatMemoryOf(runtime, 'ds', 'other-session')).toBeNull()
  expect(seatMemoryOf(runtime, 'ds', undefined)).toBeNull()
})
