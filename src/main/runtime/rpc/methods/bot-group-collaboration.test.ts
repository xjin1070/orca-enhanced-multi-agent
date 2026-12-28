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
  updateTask,
  savePromptTemplate,
  deletePromptTemplate,
  createBotSubtask,
  askTaskFollowUp,
  recordTaskFollowUpDecision,
  deleteTask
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
    const retry = updateTask(runtime, {
      groupId,
      taskId: task.id,
      expectedRevision: 6,
      patch: { status: 'claimed' }
    })
    expect(retry.tasks[0]).toMatchObject({
      status: 'claimed',
      assigneeBotId: 'ds',
      progress: 0,
      revision: 7
    })
    expect(retry.tasks[0]?.completedAt).toBeUndefined()
    expect(retry.totalProgress).toBe(0)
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

describe('group shared prompt templates', () => {
  it('keeps owner-authored templates in one group with revision checks and independent personal storage', () => {
    const { db, runtime } = memoryRuntime()
    expect(readCollaboration(runtime, groupId).templates).toEqual([])
    let snapshot = savePromptTemplate(runtime, {
      groupId,
      title: '  本群交付  ',
      content: '  只返回结果和验证证据。  ',
      tags: ['#交付', '交付', '协作', 'a', 'b', 'c', 'd'],
      pinned: true
    })
    const created = snapshot.templates[0]!
    expect(created).toMatchObject({
      groupId,
      revision: 1,
      title: '本群交付',
      content: '只返回结果和验证证据。',
      tags: ['交付', '协作', 'a', 'b', 'c'],
      pinned: true
    })
    expect(readCollaboration(runtime, 'other-group').templates).toEqual([])
    snapshot = savePromptTemplate(runtime, {
      groupId,
      templateId: created.id,
      expectedRevision: 1,
      title: '本群交付 v2',
      content: '先给证据，再给结论。',
      tags: ['交付'],
      pinned: false
    })
    expect(snapshot.templates[0]).toMatchObject({
      id: created.id,
      revision: 2,
      title: '本群交付 v2',
      pinned: false
    })
    expect(() =>
      savePromptTemplate(runtime, {
        groupId,
        templateId: created.id,
        expectedRevision: 1,
        title: 'stale',
        content: 'stale',
        tags: [],
        pinned: false
      })
    ).toThrow(/刷新/)
    expect(() =>
      savePromptTemplate(runtime, {
        groupId: 'other-group',
        templateId: created.id,
        expectedRevision: 2,
        title: 'cross-group',
        content: 'must not cross',
        tags: [],
        pinned: false
      })
    ).toThrow(/不存在/)
    expect(() =>
      deletePromptTemplate(runtime, {
        groupId,
        templateId: created.id,
        expectedRevision: 1
      })
    ).toThrow(/刷新/)
    expect(readCollaboration(runtime, groupId).templates).toHaveLength(1)
    snapshot = deletePromptTemplate(runtime, {
      groupId,
      templateId: created.id,
      expectedRevision: 2
    })
    expect(snapshot.templates).toEqual([])
    expect(readCollaboration(runtime, groupId).updatedAt).toBeGreaterThan(0)
    db.close()
  })
})

describe('lead-authored durable subtasks', () => {
  it('lets only the Bot assigned the parent task delegate to group members and feeds child progress into totals', () => {
    const { db, runtime } = memoryRuntime()
    const parent = createTask(runtime, {
      groupId,
      title: '统筹：交付发布说明',
      assigneeBotId: 'lead',
      weight: 1
    }).tasks[0]!
    expect(parent).toMatchObject({ status: 'claimed', assigneeBotId: 'lead', revision: 1 })
    const created = createBotSubtask(runtime, groupId, 'lead', ['lead', 'dev', 'reviewer'], {
      parentTaskId: parent.id,
      title: '实现发布说明生成器',
      description: '验收：生成 Markdown 并通过单测',
      assigneeBotId: 'dev',
      weight: 2
    })
    expect(created.task).toMatchObject({
      parentTaskId: parent.id,
      assigneeBotId: 'dev',
      status: 'claimed',
      progress: 0,
      revision: 1
    })
    const unassigned = createBotSubtask(runtime, groupId, 'lead', ['lead', 'dev'], {
      parentTaskId: parent.id,
      title: '补充边界用例'
    })
    expect(unassigned.task).toMatchObject({ status: 'pending', assigneeBotId: null })
    expect(() =>
      createBotSubtask(runtime, groupId, 'dev', ['lead', 'dev'], {
        parentTaskId: parent.id,
        title: '越权拆分'
      })
    ).toThrow(/父任务/)
    expect(() =>
      createBotSubtask(runtime, groupId, 'lead', ['lead', 'dev'], {
        parentTaskId: parent.id,
        title: '非法指派',
        assigneeBotId: 'outsider'
      })
    ).toThrow(/本群成员/)
    const advanced = updateTask(runtime, {
      groupId,
      taskId: created.task.id,
      expectedRevision: 1,
      patch: { status: 'in_progress', progress: 50 }
    })
    expect(advanced.tasks.find((task) => task.id === created.task.id)).toMatchObject({
      status: 'in_progress',
      progress: 50,
      revision: 2
    })
    // Rollup parent is excluded from totals; leaves: weight 2 at 50%, weight 1 at 0% => 33%.
    expect(advanced.totalProgress).toBe(33)
    expect(advanced.tasks.find((task) => task.id === parent.id)).toMatchObject({
      progressMode: 'rollup',
      progress: 33
    })
    db.close()
  })
})

describe('task pool deletion', () => {
  it('deletes a durable task with a revision guard and notifies collaboration watchers', () => {
    const { db, runtime } = memoryRuntime()
    const task = createTask(runtime, { groupId, title: '待清理任务' }).tasks[0]!
    const before = readCollaboration(runtime, groupId).updatedAt
    expect(() =>
      deleteTask(runtime, { groupId, taskId: task.id, expectedRevision: task.revision + 1 })
    ).toThrow(/刷新/)
    const after = deleteTask(runtime, { groupId, taskId: task.id, expectedRevision: task.revision })
    expect(after.tasks).toEqual([])
    expect(after.updatedAt).toBeGreaterThanOrEqual(before)
    expect(() =>
      deleteTask(runtime, { groupId, taskId: task.id, expectedRevision: task.revision })
    ).toThrow(/不存在/)
    db.close()
  })
})

describe('automatic progress lifecycle', () => {
  it('rejects manual rollup edits, derives weighted child progress and enforces review/done floors', () => {
    const { db, runtime } = memoryRuntime()
    let snap = createTask(runtime, {
      groupId,
      title: '统筹：自动进度',
      assigneeBotId: 'lead',
      progressMode: 'rollup',
      weight: 1
    })
    const parent = snap.tasks[0]!
    expect(parent).toMatchObject({ progressMode: 'rollup', progress: 0, status: 'claimed' })
    expect(() =>
      updateTask(runtime, {
        groupId,
        taskId: parent.id,
        expectedRevision: parent.revision,
        patch: { progress: 5 }
      })
    ).toThrow(/自动汇总/)
    const childA = createBotSubtask(runtime, groupId, 'lead', ['lead', 'dev', 'qa'], {
      parentTaskId: parent.id,
      title: '实现 A',
      assigneeBotId: 'dev',
      weight: 2
    }).task
    const childB = createBotSubtask(runtime, groupId, 'lead', ['lead', 'dev', 'qa'], {
      parentTaskId: parent.id,
      title: '实现 B',
      assigneeBotId: 'qa',
      weight: 1
    }).task
    expect(childA).toMatchObject({ status: 'claimed', progress: 0 })
    snap = updateTask(runtime, {
      groupId,
      taskId: parent.id,
      expectedRevision: parent.revision,
      patch: { status: 'in_progress' }
    })
    expect(snap.tasks.find((task) => task.id === parent.id)?.status).toBe('in_progress')
    snap = updateTask(runtime, {
      groupId,
      taskId: childA.id,
      expectedRevision: 1,
      patch: { status: 'in_progress', progress: 50 }
    })
    expect(snap.tasks.find((task) => task.id === parent.id)?.progress).toBe(33)
    expect(snap.totalProgress).toBe(33)
    snap = updateTask(runtime, {
      groupId,
      taskId: childA.id,
      expectedRevision: 2,
      patch: { status: 'review' }
    })
    expect(snap.tasks.find((task) => task.id === childA.id)).toMatchObject({ progress: 95 })
    expect(snap.tasks.find((task) => task.id === parent.id)?.progress).toBe(63)
    const currentParent = snap.tasks.find((task) => task.id === parent.id)!
    expect(() =>
      updateTask(runtime, {
        groupId,
        taskId: parent.id,
        expectedRevision: currentParent.revision,
        patch: { status: 'review' }
      })
    ).toThrow(/仍有子任务未完成/)
    snap = updateTask(runtime, {
      groupId,
      taskId: childA.id,
      expectedRevision: 3,
      patch: { status: 'done' }
    })
    expect(snap.tasks.find((task) => task.id === childA.id)?.progress).toBe(100)
    expect(snap.tasks.find((task) => task.id === parent.id)?.progress).toBe(67)
    snap = updateTask(runtime, {
      groupId,
      taskId: childB.id,
      expectedRevision: 1,
      patch: { status: 'in_progress' }
    })
    expect(snap.tasks.find((task) => task.id === childB.id)?.progress).toBe(0)
    snap = updateTask(runtime, {
      groupId,
      taskId: childB.id,
      expectedRevision: 2,
      patch: { status: 'done' }
    })
    expect(snap.tasks.find((task) => task.id === parent.id)?.progress).toBe(100)
    expect(snap.totalProgress).toBe(100)
    const readyParent = snap.tasks.find((task) => task.id === parent.id)!
    snap = updateTask(runtime, {
      groupId,
      taskId: parent.id,
      expectedRevision: readyParent.revision,
      patch: { status: 'review' }
    })
    expect(snap.tasks.find((task) => task.id === parent.id)).toMatchObject({
      status: 'review',
      progress: 100
    })
    db.close()
  })
})

it('delivers a rollup task directly when no children were delegated and counts its completed progress', () => {
  const { db, runtime } = memoryRuntime()
  let snap = createTask(runtime, {
    groupId,
    title: '统筹：直接交付',
    assigneeBotId: 'lead',
    progressMode: 'rollup'
  })
  const task = snap.tasks[0]!
  snap = updateTask(runtime, {
    groupId,
    taskId: task.id,
    expectedRevision: 1,
    patch: { status: 'in_progress' }
  })
  expect(snap.tasks[0]).toMatchObject({ status: 'in_progress', progress: 0 })
  snap = updateTask(runtime, {
    groupId,
    taskId: task.id,
    expectedRevision: 2,
    patch: { status: 'review' }
  })
  expect(snap.tasks[0]).toMatchObject({ status: 'review', progress: 95 })
  snap = updateTask(runtime, {
    groupId,
    taskId: task.id,
    expectedRevision: 3,
    patch: { status: 'done' }
  })
  expect(snap.tasks[0]).toMatchObject({ status: 'done', progress: 100 })
  expect(snap.totalProgress).toBe(100)
  db.close()
})

it('reopens a review task for an owner follow-up and records the assignee decision', () => {
  const { db, runtime } = memoryRuntime()
  let snap = createTask(runtime, { groupId, title: '交付物', assigneeBotId: 'worker' })
  const task = snap.tasks[0]!
  snap = updateTask(runtime, {
    groupId,
    taskId: task.id,
    expectedRevision: 1,
    patch: { status: 'in_progress', progress: 100 }
  })
  snap = updateTask(runtime, {
    groupId,
    taskId: task.id,
    expectedRevision: snap.tasks[0]!.revision,
    patch: { status: 'review', progress: 100 }
  })
  const asked = askTaskFollowUp(runtime, {
    groupId,
    taskId: task.id,
    expectedRevision: snap.tasks[0]!.revision,
    question: '为什么选择这个方案？是否可以考虑另一个方案？'
  })
  expect(asked.task).toMatchObject({
    status: 'in_progress',
    progress: 90,
    followUp: { status: 'discussing', question: '为什么选择这个方案？是否可以考虑另一个方案？' }
  })
  const decided = recordTaskFollowUpDecision(runtime, {
    groupId,
    taskId: task.id,
    expectedRevision: asked.task.revision,
    decision: '采纳用户方案，补充兼容层与回归测试。'
  })
  expect(decided.task).toMatchObject({
    status: 'review',
    progress: 100,
    followUp: { status: 'reported', decision: '采纳用户方案，补充兼容层与回归测试。' }
  })
  expect(decided.question).toContain('为什么选择这个方案')
  expect(decided.leadBotId).toBeNull()
  db.close()
})
