import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  BOT_GROUP_TRACE_MODES,
  setBotGroupTraceMode,
  useBotGroupTraceMode,
  type BotGroupTraceMode
} from './bot-group-trace-mode'

const LABELS: Record<BotGroupTraceMode, { label: string; title: string }> = {
  off: { label: '关闭', title: '保持 Orca 原始群聊视图：只显示公开发言' },
  summary: { label: '摘要', title: '每个 Bot 的回合下显示工具调用、思考摘要和改动' },
  detailed: { label: '详细', title: '默认展开 Orca 原生执行轨迹，包含工具输入与输出' }
}

/** PoC control in the group header; preference is per renderer profile. */
export function BotGroupTraceModeControl(): React.JSX.Element {
  const mode = useBotGroupTraceMode()
  useTranslate()
  return (
    <div
      role="group"
      data-bot-tour="trace-mode"
      aria-label="执行过程显示"
      title="显示执行过程（PoC）"
      className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center rounded-md border border-border/70 bg-background/80 p-0.5 text-[10px] shadow-sm backdrop-blur-sm"
    >
      <span className="px-1.5 text-chat-foreground-faint">过程</span>
      {BOT_GROUP_TRACE_MODES.map((candidate) => (
        <button
          key={candidate}
          type="button"
          title={LABELS[candidate].title}
          aria-pressed={mode === candidate}
          onClick={() => setBotGroupTraceMode(candidate)}
          className={cn(
            'rounded px-1.5 py-0.5 leading-4 transition-colors',
            mode === candidate
              ? 'bg-chat-foreground/15 font-medium text-chat-foreground'
              : 'text-chat-foreground-faint hover:bg-chat-foreground/5 hover:text-chat-foreground'
          )}
        >
          {LABELS[candidate].label}
        </button>
      ))}
    </div>
  )
}
