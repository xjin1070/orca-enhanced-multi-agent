import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { OrchestrationDb } from '../../orchestration/db/orchestration-db'
import {
  announcementPublishedEventInput,
  publishAnnouncement,
  readCollaboration
} from './bot-group-collaboration'

const groupId = 'group-a'
const databases: OrchestrationDb[] = []
afterEach(() => {
  for (const database of databases.splice(0)) {
    database.close()
  }
})
function memoryRuntime() {
  const database = new OrchestrationDb(':memory:')
  databases.push(database)
  return { database, runtime: { getOrchestrationDb: () => database } }
}

describe('announcement published team events', () => {
  it('projects every published version group-wide without attachment bytes or local paths', () => {
    const { database, runtime } = memoryRuntime()
    const root = mkdtempSync(join(tmpdir(), 'orca-announcement-events-'))
    try {
      const first = publishAnnouncement(
        runtime,
        {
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
        },
        root
      )
      const created = database.listTeamEvents(groupId)
      expect(created).toHaveLength(1)
      const event = created[0]!
      expect(event).toMatchObject({
        groupId,
        roomId: null,
        kind: 'announcement.published',
        actor: { kind: 'owner' },
        entityKind: 'announcement',
        entityId: 'announcement:group-a',
        entityRevision: 1,
        payloadVersion: 1,
        sourceKind: 'announcement',
        sourceKey: 'announcement:group-a:v1',
        createdAt: first.publishedAt
      })
      expect(event.payload).toEqual({
        groupId,
        version: 1,
        title: '规则',
        text: '只做本群工作',
        publishedAt: first.publishedAt,
        attachments: [
          {
            id: first.attachments[0]!.id,
            name: 'brief.txt',
            mime: 'text/plain',
            bytes: 4,
            kind: 'document'
          }
        ]
      })
      const serialized = JSON.stringify(event.payload)
      expect(serialized).not.toContain('dataBase64')
      expect(serialized).not.toContain('storedPath')
      expect(serialized).not.toContain(root)
      expect(first.attachments[0]!.storedPath).toBeTruthy()
      const retry = database.appendTeamEvent(announcementPublishedEventInput(first))
      expect(retry.created).toBe(false)
      expect(retry.event.seq).toBe(event.seq)
      const second = publishAnnouncement(runtime, {
        groupId,
        expectedVersion: 1,
        title: '更新',
        text: '按新版本执行',
        attachments: []
      })
      const all = database.listTeamEvents(groupId)
      expect(all.map((entry) => [entry.kind, entry.entityRevision, entry.sourceKey])).toEqual([
        ['announcement.published', 1, 'announcement:group-a:v1'],
        ['announcement.published', 2, 'announcement:group-a:v2']
      ])
      expect(all[1]).toMatchObject({
        roomId: null,
        actor: { kind: 'owner' },
        payload: { version: 2, title: '更新', text: '按新版本执行', attachments: [] }
      })
      expect(() =>
        publishAnnouncement(runtime, {
          groupId,
          expectedVersion: 1,
          title: 'stale',
          text: '',
          attachments: []
        })
      ).toThrow(/刷新/)
      expect(database.listTeamEvents(groupId)).toHaveLength(2)
      expect(readCollaboration(runtime, groupId).announcement).toEqual(second)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('rolls the announcement row back when its event cannot be written, then publishes on retry', () => {
    const { database, runtime } = memoryRuntime()
    publishAnnouncement(runtime, {
      groupId,
      expectedVersion: 0,
      title: 'v1',
      text: 'stable',
      attachments: []
    })
    database.db.exec(
      "CREATE TRIGGER reject_announcement_event BEFORE INSERT ON team_events WHEN NEW.kind = 'announcement.published' BEGIN SELECT RAISE(ABORT, 'event write failed'); END;"
    )
    expect(() =>
      publishAnnouncement(runtime, {
        groupId,
        expectedVersion: 1,
        title: 'v2',
        text: 'must not commit alone',
        attachments: []
      })
    ).toThrow(/event write failed/)
    expect(readCollaboration(runtime, groupId).announcement).toMatchObject({
      version: 1,
      title: 'v1',
      text: 'stable'
    })
    expect(database.listTeamEvents(groupId)).toHaveLength(1)
    database.db.exec('DROP TRIGGER reject_announcement_event')
    const retried = publishAnnouncement(runtime, {
      groupId,
      expectedVersion: 1,
      title: 'v2',
      text: 'committed with event',
      attachments: []
    })
    expect(retried.version).toBe(2)
    expect(readCollaboration(runtime, groupId).announcement).toEqual(retried)
    expect(database.listTeamEvents(groupId).map((event) => event.sourceKey)).toEqual([
      'announcement:group-a:v1',
      'announcement:group-a:v2'
    ])
  })
})
