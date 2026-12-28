import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { appendTeamEvent, listTeamEvents } from '../../orchestration/db/bot-groups/team-events-db'
import { projectTaskCreated, projectTaskRevision } from './task-team-events'
import { backfillTaskTeamEvents } from './task-team-events-backfill'
import type {
  BotGroupTask,
  BotGroupTaskReview,
  BotGroupTaskReviewArtifact
} from '../../../../shared/bots/bot-group-collaboration'
import type { TeamEvent, TeamEventInput } from '../../../../shared/bots/team-context-types'

const task = (over: Partial<BotGroupTask> = {}): BotGroupTask =>
  ({
    id: 't1',
    groupId: 'g1',
    revision: 1,
    title: 'Ship update',
    description: 'full requirements',
    status: 'in_progress',
    assigneeBotId: 'ds',
    progress: 20,
    progressMode: 'manual',
    weight: 1,
    priority: 'normal',
    parentTaskId: null,
    createdAt: 100,
    updatedAt: 100,
    ...over
  }) as BotGroupTask

const reviewOf = (
  revision: number,
  artifacts: BotGroupTaskReviewArtifact[] | undefined = undefined,
  over: Partial<BotGroupTaskReview> = {}
): BotGroupTaskReview => ({
  messageId: `task-review:t1:${revision}`,
  operationId: `task-review:t1:${revision}`,
  summary: `delivery r${revision}`,
  submittedAt: revision * 100,
  ...(artifacts ? { artifacts } : {}),
  ...over
})

function eventsOf(db: DatabaseSync, groupId = 'g1'): TeamEvent[] {
  return listTeamEvents.call({ db } as never, groupId) as TeamEvent[]
}

function filesOf(events: TeamEvent[]): TeamEvent[] {
  return events.filter((event) => event.kind === 'file.declared')
}

function createTaskRows(db: DatabaseSync): void {
  db.exec(
    'CREATE TABLE IF NOT EXISTS bot_group_tasks (id TEXT PRIMARY KEY, group_id TEXT NOT NULL, ordinal INTEGER NOT NULL, revision INTEGER NOT NULL, record TEXT NOT NULL, updated_at INTEGER NOT NULL)'
  )
}

function seedTask(db: DatabaseSync, value: BotGroupTask, ordinal = 1): void {
  createTaskRows(db)
  db.prepare('INSERT OR REPLACE INTO bot_group_tasks VALUES (?,?,?,?,?,?)').run(
    value.id,
    value.groupId,
    ordinal,
    value.revision,
    JSON.stringify(value),
    value.updatedAt
  )
}

describe('task and artifact team events', () => {
  it('projects creation, review submission with artifacts, and later acceptance without duplicating unchanged facts', () => {
    const db = new DatabaseSync(':memory:')
    const conn = { db } as never
    const initial = task()
    projectTaskCreated(conn, initial)
    const review = task({
      revision: 2,
      status: 'review',
      progress: 95,
      updatedAt: 200,
      review: {
        messageId: 'm',
        operationId: 'op',
        summary: 'report',
        artifacts: [
          { path: 'release/app.zip', kind: 'file' },
          { path: 'docs', kind: 'directory' }
        ],
        submittedAt: 200
      }
    } as never)
    projectTaskRevision(conn, initial, review)
    const accepted = task({ ...review, revision: 3, status: 'done', progress: 100, updatedAt: 300 })
    projectTaskRevision(conn, review, accepted)
    const events = listTeamEvents.call(conn, 'g1') as {
      kind: string
      entityId: string
      entityRevision: number
      payload: Record<string, unknown>
    }[]
    expect(events.map((e) => e.kind)).toEqual([
      'task.created',
      'task.review_submitted',
      'file.declared',
      'file.declared',
      'task.accepted'
    ])
    expect(events[1]).toMatchObject({ entityId: 't1', entityRevision: 2 })
    expect(events[1]!.payload).toMatchObject({
      previousStatus: 'in_progress',
      status: 'review',
      review: { summary: 'report' }
    })
    expect(events[1]!.payload.changed).toHaveProperty('status')
    expect(events[2]).toMatchObject({ entityId: 'release/app.zip', entityRevision: 2 })
    expect(events[4]).toMatchObject({ entityId: 't1', entityRevision: 3 })
    db.close()
  })

  it('backfills only the current task snapshot and artifacts without duplicating live events', () => {
    const db = new DatabaseSync(':memory:')
    const conn = { db } as never
    createTaskRows(db)
    const finalTask = task({
      revision: 4,
      status: 'review',
      updatedAt: 400,
      review: {
        messageId: 'm',
        operationId: 'op',
        summary: 'report',
        artifacts: [{ path: 'a.zip', kind: 'file' }],
        submittedAt: 400
      }
    } as never)
    db.prepare('INSERT INTO bot_group_tasks VALUES (?,?,?,?,?,?)').run(
      finalTask.id,
      'g1',
      1,
      4,
      JSON.stringify(finalTask),
      400
    )
    const first = backfillTaskTeamEvents(conn as never)
    expect(first).toEqual({ examined: 1, created: 2, skipped: 0 })
    const events = listTeamEvents.call(conn, 'g1') as {
      kind: string
      payloadVersion: number
      payload_json?: string
      payload: Record<string, unknown>
    }[]
    expect(events.map((e) => e.kind)).toEqual(['task.updated', 'file.declared'])
    expect(events[0]!.payload).toMatchObject({
      backfilledSnapshot: true,
      status: 'review',
      progress: 20
    })
    expect(events.every((e) => !('changed' in e.payload))).toBe(true)
    const second = backfillTaskTeamEvents(conn as never)
    expect(second).toEqual({ examined: 1, created: 0, skipped: 0 })
    db.close()
  })

  it('does not re-declare retained review artifacts across acceptance, follow-up and repeated backfill', () => {
    const db = new DatabaseSync(':memory:')
    const conn = { db } as never
    const artifacts: BotGroupTaskReviewArtifact[] = [
      { path: 'release/app.zip', kind: 'file' },
      { path: 'docs/report.md', kind: 'file' }
    ]
    const initial = task()
    projectTaskCreated(conn, initial)
    const review = task({
      revision: 2,
      status: 'review',
      progress: 95,
      updatedAt: 200,
      review: reviewOf(2, artifacts)
    })
    projectTaskRevision(conn, initial, review)
    const accepted = task({
      ...review,
      revision: 3,
      status: 'done',
      progress: 100,
      completedAt: 300,
      updatedAt: 300
    })
    projectTaskRevision(conn, review, accepted)
    const followUp = task({
      ...accepted,
      revision: 4,
      status: 'in_progress',
      progress: 70,
      updatedAt: 400,
      followUp: { question: 'Add evidence?', askedAt: 400, status: 'discussing' }
    })
    projectTaskRevision(conn, accepted, followUp)
    const progressed = task({ ...followUp, revision: 5, progress: 80, updatedAt: 500 })
    projectTaskRevision(conn, followUp, progressed)
    const events = eventsOf(db)
    const files = filesOf(events)
    expect(events.map((event) => event.kind)).toEqual([
      'task.created',
      'task.review_submitted',
      'file.declared',
      'file.declared',
      'task.accepted',
      'task.updated',
      'task.updated'
    ])
    expect(files.map((event) => [event.sourceKey, event.entityRevision])).toEqual([
      ['artifact:task:t1:rev:2:0', 2],
      ['artifact:task:t1:rev:2:1', 2]
    ])
    expect(files.every((event) => !('backfilledSnapshot' in (event.payload as object)))).toBe(true)
    seedTask(db, progressed)
    expect(backfillTaskTeamEvents(conn)).toEqual({ examined: 1, created: 0, skipped: 0 })
    expect(backfillTaskTeamEvents(conn)).toEqual({ examined: 1, created: 0, skipped: 0 })
    expect(eventsOf(db).map((event) => event.sourceKey)).toEqual(
      events.map((event) => event.sourceKey)
    )
    db.close()
  })

  it('backfills legacy accepted artifacts at the recorded submission revision, not the final revision', () => {
    for (const reviewKey of ['task-review:t1:2', 'task-report:progress:t1:2']) {
      const db = new DatabaseSync(':memory:')
      const conn = { db } as never
      const artifacts: BotGroupTaskReviewArtifact[] = [
        { path: 'release/app.zip', kind: 'file' },
        { path: 'docs/report.md', kind: 'file' }
      ]
      seedTask(
        db,
        task({
          revision: 3,
          status: 'done',
          progress: 100,
          completedAt: 300,
          updatedAt: 300,
          review: reviewOf(2, artifacts, { messageId: reviewKey, operationId: reviewKey })
        })
      )
      const first = backfillTaskTeamEvents(conn)
      expect(first).toEqual({ examined: 1, created: 3, skipped: 0 })
      const events = eventsOf(db)
      expect(events.map((event) => event.kind)).toEqual([
        'task.updated',
        'file.declared',
        'file.declared'
      ])
      const files = filesOf(events)
      expect(files.map((event) => [event.sourceKey, event.entityRevision])).toEqual([
        ['artifact:task:t1:rev:2:0', 2],
        ['artifact:task:t1:rev:2:1', 2]
      ])
      expect(files.map((event) => event.payload)).toEqual([
        {
          taskId: 't1',
          taskRevision: 2,
          path: 'release/app.zip',
          kind: 'file',
          name: 'app.zip',
          backfilledSnapshot: true
        },
        {
          taskId: 't1',
          taskRevision: 2,
          path: 'docs/report.md',
          kind: 'file',
          name: 'report.md',
          backfilledSnapshot: true
        }
      ])
      expect(
        events.some((event) => event.kind === 'file.declared' && event.entityRevision === 3)
      ).toBe(false)
      expect(backfillTaskTeamEvents(conn)).toEqual({ examined: 1, created: 0, skipped: 0 })
      expect(filesOf(eventsOf(db))).toHaveLength(2)
      db.close()
    }
  })

  it('projects and backfills rev1 review artifacts with identical identities', () => {
    const artifacts: BotGroupTaskReviewArtifact[] = [
      { path: 'build/out.bin', kind: 'file' },
      { path: 'build', kind: 'directory' } as BotGroupTaskReviewArtifact
    ]
    const snapshot = task({
      revision: 1,
      status: 'review',
      progress: 95,
      createdAt: 100,
      updatedAt: 150,
      review: reviewOf(1, artifacts, { messageId: 'legacy-import', operationId: 'legacy-import' })
    })
    const liveDb = new DatabaseSync(':memory:')
    const liveConn = { db: liveDb } as never
    expect(projectTaskCreated(liveConn, snapshot)).toEqual({ created: true, artifactsCreated: 2 })
    const liveEvents = eventsOf(liveDb)
    expect(liveEvents.map((event) => event.kind)).toEqual([
      'task.created',
      'file.declared',
      'file.declared'
    ])
    expect(
      filesOf(liveEvents).map((event) => [event.sourceKey, event.entityRevision, event.actor.name])
    ).toEqual([
      ['artifact:task:t1:rev:1:0', 1, 'task-pool'],
      ['artifact:task:t1:rev:1:1', 1, 'task-pool']
    ])
    expect(backfillTaskTeamEvents(liveConn)).toEqual({ examined: 0, created: 0, skipped: 0 })
    liveDb.close()

    const legacyDb = new DatabaseSync(':memory:')
    const legacyConn = { db: legacyDb } as never
    seedTask(legacyDb, snapshot)
    expect(backfillTaskTeamEvents(legacyConn)).toEqual({ examined: 1, created: 3, skipped: 0 })
    const legacyEvents = eventsOf(legacyDb)
    expect(legacyEvents.map((event) => event.kind)).toEqual([
      'task.created',
      'file.declared',
      'file.declared'
    ])
    expect(legacyEvents[1]!.payload).toMatchObject({
      taskId: 't1',
      taskRevision: 1,
      path: 'build/out.bin'
    })
    expect(legacyEvents[2]!.payload).toMatchObject({ kind: 'directory', name: 'build' })
    const stripped = (events: TeamEvent[]) =>
      events.map(({ seq: _seq, eventId: _eventId, ...event }) => event)
    expect(stripped(legacyEvents)).toEqual(stripped(liveEvents))
    expect(backfillTaskTeamEvents(legacyConn)).toEqual({ examined: 1, created: 0, skipped: 0 })
    legacyDb.close()
  })

  it('declares files again only when a same-status review replaces the submitted snapshot', () => {
    const db = new DatabaseSync(':memory:')
    const conn = { db } as never
    const firstArtifacts: BotGroupTaskReviewArtifact[] = [
      { path: 'release/app.zip', kind: 'file' },
      { path: 'docs/report.md', kind: 'file' }
    ]
    const secondArtifacts: BotGroupTaskReviewArtifact[] = [
      { path: 'release/app.zip', kind: 'file' },
      { path: 'docs/notes.md', kind: 'file' }
    ]
    const initial = task()
    projectTaskCreated(conn, initial)
    const firstReview = task({
      revision: 2,
      status: 'review',
      progress: 95,
      updatedAt: 200,
      review: reviewOf(2, firstArtifacts)
    })
    projectTaskRevision(conn, initial, firstReview)
    const replacement = task({
      ...firstReview,
      revision: 3,
      updatedAt: 300,
      review: reviewOf(3, secondArtifacts)
    })
    projectTaskRevision(conn, firstReview, replacement)
    const reviewedAgain = task({ ...replacement, revision: 4, progress: 96, updatedAt: 400 })
    projectTaskRevision(conn, replacement, reviewedAgain)
    const accepted = task({
      ...reviewedAgain,
      revision: 5,
      status: 'done',
      progress: 100,
      completedAt: 500,
      updatedAt: 500
    })
    projectTaskRevision(conn, reviewedAgain, accepted)
    const events = eventsOf(db)
    expect(events.map((event) => event.kind)).toEqual([
      'task.created',
      'task.review_submitted',
      'file.declared',
      'file.declared',
      'task.updated',
      'file.declared',
      'file.declared',
      'task.updated',
      'task.accepted'
    ])
    expect(
      filesOf(events).map((event) => [
        event.sourceKey,
        (event.payload as Record<string, unknown>).taskRevision
      ])
    ).toEqual([
      ['artifact:task:t1:rev:2:0', 2],
      ['artifact:task:t1:rev:2:1', 2],
      ['artifact:task:t1:rev:3:0', 3],
      ['artifact:task:t1:rev:3:1', 3]
    ])
    seedTask(db, accepted)
    expect(backfillTaskTeamEvents(conn)).toEqual({ examined: 1, created: 0, skipped: 0 })
    expect(filesOf(eventsOf(db))).toHaveLength(4)
    db.close()
  })

  it('does not add canonical artifacts when an older backfill already declared them at the final revision', () => {
    const db = new DatabaseSync(':memory:')
    const conn = { db } as never
    const artifacts: BotGroupTaskReviewArtifact[] = [
      { path: 'release/app.zip', kind: 'file' },
      { path: 'docs/report.md', kind: 'file' }
    ]
    const finalTask = task({
      revision: 3,
      status: 'done',
      progress: 100,
      completedAt: 300,
      updatedAt: 300,
      review: reviewOf(2, artifacts)
    })
    seedTask(db, finalTask)
    const oldEvent: TeamEventInput = {
      groupId: 'g1',
      roomId: null,
      kind: 'task.updated',
      actor: { kind: 'system' as const, name: 'task-backfill' },
      entityKind: 'task',
      entityId: 't1',
      entityRevision: 3,
      payload: { backfilledSnapshot: true, taskId: 't1', status: 'done', review: finalTask.review },
      sourceKind: 'task',
      sourceKey: 'task:t1:rev:3',
      createdAt: 300
    }
    appendTeamEvent.call(conn, oldEvent)
    for (const [index, artifact] of artifacts.entries()) {
      appendTeamEvent.call(conn, {
        groupId: 'g1',
        roomId: null,
        kind: 'file.declared',
        actor: { kind: 'system', name: 'task-backfill' },
        entityKind: 'file',
        entityId: artifact.path,
        entityRevision: 3,
        payload: {
          taskId: 't1',
          taskRevision: 3,
          path: artifact.path,
          kind: artifact.kind ?? 'file',
          name: artifact.path.split('/').at(-1),
          backfilledSnapshot: true
        },
        sourceKind: 'artifact',
        sourceKey: `artifact:task:t1:rev:3:${index}`,
        createdAt: 300
      })
    }
    expect(backfillTaskTeamEvents(conn)).toEqual({ examined: 1, created: 0, skipped: 0 })
    const files = filesOf(eventsOf(db))
    expect(files).toHaveLength(2)
    expect(files.every((event) => event.entityRevision === 3)).toBe(true)
    expect(backfillTaskTeamEvents(conn)).toEqual({ examined: 1, created: 0, skipped: 0 })
    db.close()
  })

  it('recognises existing live artifact declarations even when the legacy review key has no revision', () => {
    const db = new DatabaseSync(':memory:')
    const conn = { db } as never
    const artifacts: BotGroupTaskReviewArtifact[] = [{ path: 'release/app.zip', kind: 'file' }]
    seedTask(
      db,
      task({
        revision: 3,
        status: 'done',
        progress: 100,
        completedAt: 300,
        updatedAt: 300,
        review: reviewOf(2, artifacts, { messageId: 'opaque', operationId: 'opaque' })
      })
    )
    appendTeamEvent.call(conn, {
      groupId: 'g1',
      roomId: null,
      kind: 'file.declared',
      actor: { kind: 'system', name: 'task-pool' },
      entityKind: 'file',
      entityId: 'release/app.zip',
      entityRevision: 2,
      payload: {
        taskId: 't1',
        taskRevision: 2,
        path: 'release/app.zip',
        kind: 'file',
        name: 'app.zip'
      },
      sourceKind: 'artifact',
      sourceKey: 'artifact:task:t1:rev:2:0',
      createdAt: 200
    })
    expect(backfillTaskTeamEvents(conn)).toEqual({ examined: 1, created: 1, skipped: 0 })
    const events = eventsOf(db)
    expect(events.map((event) => event.kind)).toEqual(['file.declared', 'task.updated'])
    expect(backfillTaskTeamEvents(conn)).toEqual({ examined: 1, created: 0, skipped: 0 })
    db.close()
  })
})
