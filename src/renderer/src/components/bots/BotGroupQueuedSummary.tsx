import { ListEnd } from 'lucide-react'
import type { BotGroupMessage } from '../../../../shared/bots/groups/bot-group'
import type { BotGroupSession } from './groups/BotGroupSessionReader'
import { heldGroupQueueActionsOf } from './BotGroupQueuedOwnerActions'

/** Counts live queue holds, so canceled, sent-now and already-running posts leave the summary immediately. */
export function groupQueueCountsByAgent(
  messages: readonly BotGroupMessage[],
  sessions: ReadonlyMap<string, BotGroupSession>
): { total: number; agents: { botId: string; name: string; count: number }[] } {
  const counts = new Map<string, { botId: string; name: string; count: number }>()
  for (const message of messages) {
    for (const held of heldGroupQueueActionsOf(message, sessions)) {
      const current = counts.get(held.botId)
      if (current) current.count += 1
      else counts.set(held.botId, { botId: held.botId, name: held.botName, count: 1 })
    }
  }
  const agents = [...counts.values()]
  return { total: agents.reduce((sum, agent) => sum + agent.count, 0), agents }
}

/** A compact DSH-like strip above the group composer: total queued posts and who holds them. */
export function BotGroupQueuedSummary({
  messages,
  sessions
}: {
  messages: readonly BotGroupMessage[]
  sessions: ReadonlyMap<string, BotGroupSession>
}): React.JSX.Element | null {
  const { total, agents } = groupQueueCountsByAgent(messages, sessions)
  if (total === 0) return null
  return (
    <div
      role="status"
      aria-live="polite"
      data-bot-group-queued-summary={total}
      className="mx-auto mb-1.5 flex w-[calc(100%-1.25rem)] max-w-[calc(var(--chat-content-max-width)-1.25rem)] flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-border/60 bg-background/75 px-2.5 py-1.5 text-[11px] leading-4 text-muted-foreground shadow-xs"
    >
      <span className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground">
        <ListEnd aria-hidden className="size-3.5 text-sky-500" />有 {total} 条排队消息
      </span>
      {agents.map((agent) => (
        <span
          key={agent.botId}
          data-bot-group-queued-agent={agent.botId}
          data-count={agent.count}
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border/60 bg-muted/45 px-1.5 py-0.5 text-[10px]"
        >
          <span aria-hidden className="size-1.5 rounded-full bg-sky-500" />
          {agent.name} {agent.count} 条
        </span>
      ))}
    </div>
  )
}
