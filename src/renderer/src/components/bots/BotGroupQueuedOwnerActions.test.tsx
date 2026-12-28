// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { BotGroupMessage } from '../../../../shared/bots/groups/bot-group'
import {
  BotGroupQueuedOwnerActions,
  isWithdrawnQueuedOwnerMessage
} from './BotGroupQueuedOwnerActions'
import type { BotGroupSession } from './groups/BotGroupSessionReader'

afterEach(cleanup)

function queuedMessage(extra: Record<string, unknown> = {}): BotGroupMessage {
  return {
    id: 'owner-queued',
    groupId: 'g',
    sequence: 10,
    author: { kind: 'owner' },
    text: '需要修改的原始内容',
    createdAt: 1,
    followUps: 'queue',
    followUpDelivery: 'queue',
    turns: [
      {
        operationId: 'queued-operation',
        botId: 'ds',
        botName: 'DS',
        sessionId: 'seat-ds',
        agent: 'dsh',
        avatar: null
      }
    ],
    ...extra
  } as never
}

function fakeSessions(overrides: Record<string, unknown> = {}) {
  const remove = vi.fn(async () => {})
  const steer = vi.fn(async () => {})
  const session = {
    queuedMessages: {
      holds: (operationId: string) => operationId === 'queued-operation',
      pending: () => null,
      remove,
      steer,
      ...overrides
    }
  } as unknown as BotGroupSession
  return { sessions: new Map([['seat-ds', session]]), remove, steer }
}

it('offers cancel and immediate send only while the queued turn is still held', async () => {
  const { sessions, remove, steer } = fakeSessions()
  const { container, rerender } = render(
    <BotGroupQueuedOwnerActions message={queuedMessage()} sessions={sessions} />
  )
  expect(container.querySelector('[data-bot-group-queue-action="cancel"]')?.textContent).toContain(
    '取消发送'
  )
  fireEvent.click(screen.getByRole('button', { name: '立即发送' }))
  await waitFor(() => expect(steer).toHaveBeenCalledWith('queued-operation'))
  fireEvent.click(screen.getByRole('button', { name: '取消发送' }))
  await waitFor(() => expect(remove).toHaveBeenCalledWith('queued-operation'))

  rerender(<BotGroupQueuedOwnerActions message={queuedMessage()} sessions={new Map()} />)
  expect(container.querySelector('[data-bot-group-queue-actions]')).toBeNull()
})

it('withdraws the queued entry and restores its text for editing when text-only', async () => {
  const { sessions, remove } = fakeSessions()
  const onEdit = vi.fn()
  const { container } = render(
    <BotGroupQueuedOwnerActions message={queuedMessage()} sessions={sessions} onEdit={onEdit} />
  )
  fireEvent.click(screen.getByRole('button', { name: '编辑' }))
  await waitFor(() => expect(onEdit).toHaveBeenCalledTimes(1))
  expect(remove).toHaveBeenCalledWith('queued-operation')
  // Image-bearing queued messages keep cancel/send-now but do not silently discard their attachments on edit.
  cleanup()
  const imageView = render(
    <BotGroupQueuedOwnerActions
      message={queuedMessage({ images: [{ path: 'x.png', name: 'x.png', bytes: 1 }] })}
      sessions={sessions}
      onEdit={onEdit}
    />
  )
  expect(imageView.queryByRole('button', { name: '编辑' })).toBeNull()
  expect(container).toBeTruthy()
})

it('treats an owner post whose every queued turn was withdrawn as no longer visible', () => {
  const withdrawn = queuedMessage({
    turns: [
      { ...queuedMessage().turns[0], failure: { code: 'groupTurnInactive' }, error: 'inactive' }
    ]
  })
  expect(isWithdrawnQueuedOwnerMessage(withdrawn)).toBe(true)
  expect(isWithdrawnQueuedOwnerMessage(queuedMessage())).toBe(false)
})
