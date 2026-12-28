import { useState } from 'react'
import { ArrowUp, Loader2, Pencil, Trash2 } from 'lucide-react'
import type { BotGroupMessage } from '../../../../shared/bots/groups/bot-group'
import type { BotGroupSession } from './groups/BotGroupSessionReader'

export type HeldGroupQueueAction = {
  session: BotGroupSession
  operationId: string
  botId: string
  botName: string
}

/** A queued owner post is still reversible only while a member's session holds it unread in its queue. */
export function heldGroupQueueActionsOf(
  message: BotGroupMessage,
  sessions: ReadonlyMap<string, BotGroupSession>
): HeldGroupQueueAction[] {
  if (message.author.kind !== 'owner') return []
  return message.turns.flatMap((turn) => {
    const session = sessions.get(turn.sessionId)
    return session?.queuedMessages.holds(turn.operationId)
      ? [{ session, operationId: turn.operationId, botId: turn.botId, botName: turn.botName }]
      : []
  })
}

export function BotGroupQueuedOwnerActions({
  message,
  sessions,
  onEdit
}: {
  message: BotGroupMessage
  sessions: ReadonlyMap<string, BotGroupSession>
  onEdit?: (message: BotGroupMessage) => void
}): React.JSX.Element | null {
  const [busy, setBusy] = useState<'send' | 'cancel' | 'edit' | null>(null)
  const held = heldGroupQueueActionsOf(message, sessions)
  if (held.length === 0) return null
  const pending = held.some(
    ({ session, operationId }) => session.queuedMessages.pending(operationId) !== null
  )
  const disabled = busy !== null || pending
  const run = async (action: 'send' | 'cancel' | 'edit') => {
    if (disabled) return
    setBusy(action)
    try {
      if (action === 'send') {
        await Promise.all(
          held.map(({ session, operationId }) => session.queuedMessages.steer(operationId))
        )
      } else {
        await Promise.all(
          held.map(({ session, operationId }) => session.queuedMessages.remove(operationId))
        )
        if (action === 'edit') onEdit?.(message)
      }
    } finally {
      setBusy(null)
    }
  }
  const buttonClass =
    'inline-flex items-center gap-0.5 rounded-md border border-border/60 bg-background/60 px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-45'
  const canEdit = !message.images?.length && onEdit !== undefined
  return (
    <div
      data-bot-group-queue-actions=""
      className="mt-0.5 flex flex-wrap items-center justify-end gap-1"
    >
      <button
        type="button"
        data-bot-group-queue-action="send"
        disabled={disabled}
        title="不再等当前回合，立即处理这条排队消息"
        onClick={() => void run('send')}
        className={`${buttonClass} text-sky-700 dark:text-sky-300`}
      >
        {busy === 'send' ? (
          <Loader2 aria-hidden className="size-3 animate-spin" />
        ) : (
          <ArrowUp aria-hidden className="size-3" />
        )}
        立即发送
      </button>
      {canEdit ? (
        <button
          type="button"
          data-bot-group-queue-action="edit"
          disabled={disabled}
          title="取消这条排队消息并把原文放回输入框修改"
          onClick={() => void run('edit')}
          className={buttonClass}
        >
          {busy === 'edit' ? (
            <Loader2 aria-hidden className="size-3 animate-spin" />
          ) : (
            <Pencil aria-hidden className="size-3" />
          )}
          编辑
        </button>
      ) : null}
      <button
        type="button"
        data-bot-group-queue-action="cancel"
        disabled={disabled}
        title="取消这条尚未开始执行的排队消息"
        onClick={() => void run('cancel')}
        className={`${buttonClass} text-rose-600 hover:bg-rose-500/10 hover:text-rose-500 dark:text-rose-400`}
      >
        {busy === 'cancel' ? (
          <Loader2 aria-hidden className="size-3 animate-spin" />
        ) : (
          <Trash2 aria-hidden className="size-3" />
        )}
        取消发送
      </button>
    </div>
  )
}

/** Withdrawn queue cards settle their room turn as inactive; they are no longer part of the visible chat. */
export function isWithdrawnQueuedOwnerMessage(message: BotGroupMessage): boolean {
  if (message.author.kind !== 'owner' || message.turns.length === 0) return false
  return message.turns.every((turn) => turn.failure?.code === 'groupTurnInactive')
}
