import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  acknowledgeAnnouncement,
  atomicClaimTask,
  markCardsDelivered,
  savePublicCard,
  createTask,
  publishAnnouncement,
  readCollaboration,
  stopTask,
  updateTask
} from './bot-group-collaboration'

function memoryRuntime(db = new DatabaseSync(':memory:')) {
  return { db, runtime: { getOrchestrationDb: () => ({ db }) } as never }
}
const groupId = 'group-a'

describe('persistent group collaboration', () => {
  it('publishes versioned attachments and records per-bot acknowledgement', () => {
    const { db, runtime } = memoryRuntime()
    expect(readCollaboration(runtime, groupId).announcement).toBeNull()
    const published = publishAnnouncement(runtime, {
      groupId,
      expectedVersion: 0,
      title: '规则',
      text: '只做本群工作',
      attachments: [
        {
          name: 'brief.txt',
          mime: 'text/plain',
          bytes: 4,
          dataBase64: Buffer.from('test').toString('base64')
        }
      ]
    })
    expect(published).toMatchObject({
      version: 1,
      title: '规则',
      attachments: [{ name: 'brief.txt', kind: 'document', bytes: 4 }]
    })
    expect(() =>
      publishAnnouncement(runtime, {
        groupId,
        expectedVersion: 0,
        title: 'stale',
        text: '',
        attachments: []
      })
    ).toThrow(/刷新/)
    acknowledgeAnnouncement(runtime, { groupId, botId: 'ds', version: 1 })
    expect(readCollaboration(runtime, groupId).reads).toMatchObject([{ botId: 'ds', version: 1 }])
    expect(() =>
      acknowledgeAnnouncement(runtime, { groupId, botId: 'codex', version: 99 })
    ).toThrow(/版本/)
    expect(readCollaboration(runtime, 'other-group').announcement).toBeNull()
    const root = mkdtempSync(join(tmpdir(), 'orca-announcement-'))
    try {
      publishAnnouncement(
        runtime,
        {
          groupId,
          expectedVersion: 1,
          title: '附件',
          text: '请读',
          attachments: [
            {
              name: 'spec.txt',
              mime: 'text/plain',
              bytes: 4,
              dataBase64: Buffer.from('spec').toString('base64')
            }
          ]
        },
        root
      )
      const stored = readCollaboration(runtime, groupId).announcement!.attachments[0]!
      expect(stored.storedPath).toBeTruthy()
      expect(readFileSync(stored.storedPath!, 'utf8')).toBe('spec')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
    db.close()
  })
  it('persists task transitions with revision checks and weighted total progress', async () => {
    const { db, runtime } = memoryRuntime()
    let snap = createTask(runtime, { groupId, title: '实现', description: '写代码', weight: 3 })
    const task = snap.tasks[0]!
    expect(task).toMatchObject({ status: 'pending', progress: 0, assigneeBotId: null })
    expect(snap.totalProgress).toBe(0)
    snap = updateTask(runtime, {
      groupId,
      taskId: task.id,
      expectedRevision: 1,
      patch: { assigneeBotId: 'ds' }
    })
    expect(snap.tasks[0]).toMatchObject({ status: 'claimed', assigneeBotId: 'ds', revision: 2 })
    snap = updateTask(runtime, {
      groupId,
      taskId: task.id,
      expectedRevision: 2,
      patch: { status: 'in_progress', progress: 50 }
    })
    expect(snap.tasks[0]).toMatchObject({ status: 'in_progress', progress: 50, revision: 3 })
    expect(snap.totalProgress).toBe(50)
    expect(() =>
      updateTask(runtime, {
        groupId,
        taskId: task.id,
        expectedRevision: 1,
        patch: { progress: 99 }
      })
    ).toThrow(/刷新/)
    const stopped = await stopTask(runtime, async () => undefined, {
      groupId,
      taskId: task.id,
      expectedRevision: 3
    })
    expect(stopped.tasks[0]).toMatchObject({ status: 'stopped', progress: 50, revision: 4 })
    const retried = updateTask(runtime, {
      groupId,
      taskId: task.id,
      expectedRevision: 4,
      patch: { status: 'in_progress', progress: 90 }
    })
    expect(retried.tasks[0]).toMatchObject({ status: 'in_progress', progress: 90, revision: 5 })
    const done = updateTask(runtime, {
      groupId,
      taskId: task.id,
      expectedRevision: 5,
      patch: { status: 'done' }
    })
    expect(done.tasks[0]).toMatchObject({ status: 'done', progress: 100, revision: 6 })
    expect(done.totalProgress).toBe(100)
    db.close()
  })
})

describe('atomic Bot claim', () => {
  it('only one Bot can claim a pending task at the same revision', () => {
    const { db, runtime } = memoryRuntime()
    const created = createTask(runtime, { groupId, title: '领取测试' }).tasks[0]!
    const claimed = atomicClaimTask(runtime, groupId, 'ds', created.id, created.revision).tasks[0]!
    expect(claimed).toMatchObject({ status: 'claimed', assigneeBotId: 'ds', revision: 2 })
    expect(() => atomicClaimTask(runtime, groupId, 'codex', created.id, created.revision)).toThrow(
      /领取/
    )
    db.close()
  })
})

describe('public collaboration cards', () => {
  it('stores only public fields, updates, withdraws and records group deliveries', () => {
    const { db, runtime } = memoryRuntime()
    const saved = savePublicCard(runtime, {
      botId: 'qwen',
      specialties: '轻量代码',
      responsibilities: '脚本维护',
      avoid: '大型改造',
      skills: ['TypeScript'],
      workDirectories: ['D:/work/qwen']
    })
    expect(saved).toMatchObject({
      botId: 'qwen',
      specialties: '轻量代码',
      avoid: '大型改造',
      skills: ['TypeScript']
    })
    expect(readCollaboration(runtime, groupId).cards).toHaveLength(1)
    markCardsDelivered(runtime, groupId, ['ds'], `qwen:${saved.updatedAt}`)
    expect(readCollaboration(runtime, groupId).cardDeliveries).toMatchObject([
      { botId: 'ds', cardsHash: `qwen:${saved.updatedAt}` }
    ])
    expect(readCollaboration(runtime, 'other-group').cardDeliveries).toEqual([])
    savePublicCard(runtime, {
      botId: 'qwen',
      specialties: '',
      responsibilities: '',
      avoid: '',
      skills: [],
      workDirectories: []
    })
    expect(readCollaboration(runtime, groupId).cards).toEqual([])
    db.close()
  })
})
