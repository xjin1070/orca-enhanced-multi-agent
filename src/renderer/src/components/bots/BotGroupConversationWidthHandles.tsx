import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/class-names'
import {
  BOT_GROUP_CONVERSATION_DEFAULT_WIDTH,
  BOT_GROUP_CONVERSATION_MAX_WIDTH,
  BOT_GROUP_CONVERSATION_MIN_WIDTH,
  botGroupConversationWidthForKey,
  clampBotGroupConversationWidth
} from './bot-group-conversation-width'

type WidthSide = 'left' | 'right'

/** Symmetric drag rails on the centered conversation column; the right collaboration sidebar never moves. */
export function BotGroupConversationWidthHandles({
  width,
  onChange
}: {
  width: number
  onChange: (width: number) => void
}): React.JSX.Element {
  const overlayRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<AbortController | null>(null)
  const [dragging, setDragging] = useState<WidthSide | null>(null)
  const [availableWidth, setAvailableWidth] = useState(BOT_GROUP_CONVERSATION_MAX_WIDTH)
  const effectiveMax = Math.max(BOT_GROUP_CONVERSATION_MIN_WIDTH, availableWidth)

  // The width control follows the chat pane, including full-screen and sidebar resize.
  useEffect(() => {
    const overlay = overlayRef.current
    if (!overlay) return
    const measure = (): void => {
      const next = Math.floor(overlay.getBoundingClientRect().width)
      if (next > 0) setAvailableWidth(next)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(overlay)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [])

  const liveMaxWidth = (): number => {
    const measured = Math.floor(overlayRef.current?.getBoundingClientRect().width ?? 0)
    return Math.max(BOT_GROUP_CONVERSATION_MIN_WIDTH, measured > 0 ? measured : effectiveMax)
  }

  useEffect(
    () => () => {
      dragRef.current?.abort()
      dragRef.current = null
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    },
    []
  )

  const startDrag = (side: WidthSide) => (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    dragRef.current?.abort()
    const drag = new AbortController()
    dragRef.current = drag
    const startX = event.clientX
    const startWidth = Math.min(
      innerRef.current?.getBoundingClientRect().width ?? width,
      liveMaxWidth()
    )
    setDragging(side)
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    const finish = (): void => {
      drag.abort()
      if (dragRef.current === drag) dragRef.current = null
      setDragging(null)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    window.addEventListener(
      'pointermove',
      (move) => {
        const delta = side === 'left' ? startX - move.clientX : move.clientX - startX
        onChange(clampBotGroupConversationWidth(startWidth + delta, liveMaxWidth()))
      },
      { signal: drag.signal }
    )
    window.addEventListener('pointerup', finish, { signal: drag.signal, once: true })
    window.addEventListener('pointercancel', finish, { signal: drag.signal, once: true })
    window.addEventListener('blur', finish, { signal: drag.signal, once: true })
  }

  return (
    <div
      ref={overlayRef}
      data-bot-conversation-width-overlay=""
      data-bot-conversation-available-width={effectiveMax}
      className="pointer-events-none absolute inset-0 z-30 flex justify-center"
    >
      <div
        ref={innerRef}
        data-bot-conversation-width-column=""
        className="relative h-full w-full max-w-(--chat-content-max-width)"
      >
        {(['left', 'right'] as const).map((side) => (
          <div
            key={side}
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label={`调整会话正文宽度（${side === 'left' ? '左' : '右'}边缘）`}
            aria-valuemin={BOT_GROUP_CONVERSATION_MIN_WIDTH}
            aria-valuemax={effectiveMax}
            aria-valuenow={width}
            aria-valuetext={`${width}px`}
            data-bot-conversation-width-handle={side}
            title="拖动调整会话正文宽度，最大可铺满当前群聊区域；双击恢复默认；聚焦后可用方向键微调"
            onPointerDown={startDrag(side)}
            onDoubleClick={() =>
              onChange(
                clampBotGroupConversationWidth(BOT_GROUP_CONVERSATION_DEFAULT_WIDTH, effectiveMax)
              )
            }
            onKeyDown={(event) => {
              if (event.metaKey || event.ctrlKey || event.altKey) return
              const next = botGroupConversationWidthForKey(
                event.key,
                width,
                side,
                event.shiftKey,
                effectiveMax
              )
              if (next === null) return
              event.preventDefault()
              event.stopPropagation()
              if (next !== width) onChange(next)
            }}
            className={cn(
              'group/handle pointer-events-auto absolute top-1/2 h-28 w-2 -translate-y-1/2 cursor-col-resize outline-none',
              side === 'left' ? 'left-0 -translate-x-1/2' : 'right-0 translate-x-1/2'
            )}
          >
            <span
              aria-hidden="true"
              data-bot-conversation-width-grip={side}
              className={cn(
                'pointer-events-none absolute top-1/2 left-1/2 h-10 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full border border-border/70 bg-muted-foreground/30 shadow-sm transition-[height,width,background-color,border-color] duration-150',
                dragging === side
                  ? 'h-16 w-1.5 border-amber-500 bg-amber-500 shadow-[0_0_0_3px_rgba(245,158,11,0.16)]'
                  : 'group-hover/handle:h-14 group-hover/handle:w-1.5 group-hover/handle:border-amber-500/70 group-hover/handle:bg-amber-500 group-focus-visible/handle:h-14 group-focus-visible/handle:w-1.5 group-focus-visible/handle:border-amber-500 group-focus-visible/handle:bg-amber-500'
              )}
            />
          </div>
        ))}
      </div>
    </div>
  )
}
