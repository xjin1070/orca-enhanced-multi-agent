import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { BotSidebarSubsection } from './bot-sidebar-sections'

const LABELS: Record<BotSidebarSubsection, string> = { bots: '单个 Bot', groups: 'Agent 协作' }

/** Clickable heading that separates and folds individual Bots from Bot group chats. */
export function BotSidebarSubsectionLabel({
  kind,
  count,
  collapsed,
  onToggle,
  className
}: {
  kind: BotSidebarSubsection
  count: number
  collapsed: boolean
  onToggle: () => void
  className?: string
}): React.JSX.Element {
  const label = LABELS[kind]
  return (
    <button
      type="button"
      aria-expanded={!collapsed}
      aria-label={`${label}（${count}）${collapsed ? '，已折叠' : '，已展开'}`}
      title={collapsed ? `展开${label}` : `折叠${label}`}
      data-bot-sidebar-subsection={kind}
      data-bot-tour={kind === 'groups' ? 'sidebar-groups' : 'sidebar-bots'}
      data-collapsed={collapsed ? '' : undefined}
      onClick={onToggle}
      className={cn(
        'flex w-full select-none items-center gap-1 rounded-md px-2 pb-1 pt-2.5 text-left text-[11px] font-semibold leading-4 text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground',
        className
      )}
    >
      <ChevronRight
        aria-hidden
        className={cn('size-3 shrink-0 transition-transform', !collapsed && 'rotate-90')}
      />
      <span>{label}</span>
      {count > 0 ? (
        <span className="rounded-full bg-muted px-1.5 text-[10px] font-medium leading-4">
          {count}
        </span>
      ) : null}
      <span aria-hidden className="h-px min-w-2 flex-1 bg-border/60" />
    </button>
  )
}
