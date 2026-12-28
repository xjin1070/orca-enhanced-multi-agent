import type { ReactElement } from 'react'
import { Reply } from 'lucide-react'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { nativeChatReplyQuoteOf } from '@/store/native-chat/replies/native-chat-reply-quote'

export type NativeChatReplyQuote = NonNullable<ReturnType<typeof nativeChatReplyQuoteOf>>

function repliedToLabel(quote: NativeChatReplyQuote, t: Translate): string {
  return quote.author === 'agent'
    ? t('components.native-chat.reply.repliedTo', 'Replied to {{name}}', {
        name: quote.label ?? ''
      })
    : t('components.native-chat.reply.repliedToYou', 'Replied to your message')
}

const firstLine = (text: string): string => text.split(/\r?\n/).find((line) => line.trim()) ?? ''

/** The one-line summary leaves out quoted lines, so only the full quote shows them. */
export function nativeChatReplySummaryOmits(quote: NativeChatReplyQuote): boolean {
  return quote.excerpt.split(/\r?\n/).filter((line) => line.trim()).length > 1
}

/** Hover/focus preview shared by a sent quote and the composer's active reply strip. */
export function NativeChatReplyPreview({
  heading,
  excerpt,
  children
}: {
  heading: string
  excerpt: string
  children: ReactElement
}): React.JSX.Element {
  return (
    <HoverCard openDelay={220} closeDelay={140}>
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent
        side="top"
        align="start"
        sideOffset={6}
        collisionPadding={12}
        data-native-chat-reply-card=""
        className="w-[min(36rem,calc(100vw-2rem))] overflow-hidden p-0"
      >
        <div className="flex min-w-0 flex-col">
          <div className="flex shrink-0 items-center gap-1.5 border-b border-border/60 px-3 py-2 text-[11px] font-medium text-sky-600 dark:text-sky-300">
            <Reply aria-hidden className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">{heading}</span>
            <span className="ml-auto shrink-0 text-[10px] font-normal text-muted-foreground">
              引用内容
            </span>
          </div>
          <div
            tabIndex={0}
            data-native-chat-reply-preview=""
            aria-label={`${heading}的引用内容`}
            className="scrollbar-sleek max-h-[min(22rem,calc(var(--radix-hover-card-content-available-height)-2.25rem))] min-h-12 overflow-y-auto overscroll-contain whitespace-pre-wrap break-words px-3 py-2.5 text-xs leading-5 text-popover-foreground outline-none select-text focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sky-500/50"
          >
            {excerpt || '（无文字内容）'}
          </div>
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}

/** The quote the agent received, shown to the user as one compact, muted line beside their words. */
export function NativeChatReplyQuoteChip({
  quote,
  className,
  measureExcerpt
}: {
  quote: NativeChatReplyQuote
  className?: string
  /** Reports whether the excerpt is cut off, for a card that offers its full quote. */
  measureExcerpt?: (line: HTMLElement | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <NativeChatReplyPreview heading={repliedToLabel(quote, t)} excerpt={quote.excerpt}>
      <div
        tabIndex={0}
        data-native-chat-reply-chip=""
        className={cn(
          'mb-1.5 flex min-w-0 items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring',
          className
        )}
      >
        <Reply aria-hidden className="size-3 shrink-0" />
        <span className="shrink-0">{repliedToLabel(quote, t)}</span>
        <span aria-hidden>·</span>
        <span ref={measureExcerpt} className="min-w-0 truncate">
          {firstLine(quote.excerpt)}
        </span>
      </div>
    </NativeChatReplyPreview>
  )
}

/** The whole quote under an opened queued card, muted so the user's own words lead. */
export function NativeChatReplyQuoteFull({
  quote
}: {
  quote: NativeChatReplyQuote
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="mt-1.5 border-l-2 border-border pl-2 text-xs text-muted-foreground">
      <div className="flex items-center gap-1">
        <Reply aria-hidden className="size-3 shrink-0" />
        <span>{repliedToLabel(quote, t)}</span>
      </div>
      <p className="mt-0.5 whitespace-pre-wrap break-words">{quote.excerpt}</p>
    </div>
  )
}
