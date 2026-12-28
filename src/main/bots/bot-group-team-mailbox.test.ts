import { expect, it } from 'vitest'
import { prepareGroupMailBody } from './groups/bot-group-peer-requests'
import { room, setup } from './groups/bot-group-recovery.test-fixture'

it('prepends one frozen team-context block to group mailbox bodies and reuses the batch on native retries', () => {
  const previous = process.env.ORCA_TEAM_CONTEXT_V1
  process.env.ORCA_TEAM_CONTEXT_V1 = '1'
  try {
    const { groups, db } = setup()
    const group = room()
    groups.store.put(group)
    groups.store.append({
      id: 'team-mail-seed',
      groupId: group.id,
      author: { kind: 'owner' },
      text: 'seed event visible to the member',
      createdAt: 1,
      turns: []
    })
    const input = {
      sessionId: 'bot-group-member-release',
      operationId: 'mail-op-1',
      body: { blocks: [{ type: 'text', text: 'original mail body' }] }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: prepareBody only reads sessionId, operationId and body.blocks.
    const first = prepareGroupMailBody(groups, input as never)
    expect(first.blocks).toHaveLength(2)
    expect(first.blocks[0]).toMatchObject({ type: 'text' })
    expect((first.blocks[0] as { text: string }).text).toContain('<team_context coverage=')
    expect(first.blocks[1]).toEqual({ type: 'text', text: 'original mail body' })
    const frozen = db.getTeamMemberBatch('mail-op-1')
    expect(frozen).toMatchObject({
      operationId: 'mail-op-1',
      groupId: 'release',
      memberId: 'bot-group-member-release',
      state: 'prepared'
    })
    // A native retry may re-present the already prepared object: no duplicate marker is stacked.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: second call presents the returned prepared body.
    expect(prepareGroupMailBody(groups, { ...input, body: first } as never)).toBe(first)
    // A retry with a fresh original body gets the exact same frozen text for this operation.
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: same minimal input shape as above.
    const retried = prepareGroupMailBody(groups, input as never)
    expect(retried.blocks).toHaveLength(2)
    expect((retried.blocks[0] as { text: string }).text).toBe(
      (first.blocks[0] as { text: string }).text
    )
    expect(db.getTeamMemberBatch('mail-op-1')?.contextText).toBe(frozen?.contextText)
    // Non-group sessions are untouched even while the team-context flag is on.
    const ordinary = { ...input, sessionId: 'ordinary-chat-session' }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: non-member path returns body untouched.
    expect(prepareGroupMailBody(groups, ordinary as never)).toBe(ordinary.body)
  } finally {
    if (previous === undefined) {
      delete process.env.ORCA_TEAM_CONTEXT_V1
    } else {
      process.env.ORCA_TEAM_CONTEXT_V1 = previous
    }
  }
})
