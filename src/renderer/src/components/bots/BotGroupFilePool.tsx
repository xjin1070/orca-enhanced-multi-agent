import { useRef, useState } from 'react'
import { AtSign, Copy, Eye, FileText, FolderOpen, Paperclip } from 'lucide-react'
import { toast } from 'sonner'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { createNativeChatFileHref } from '../../../../shared/native-chat/file-access/native-chat-href-routing'
import { nativeChatFileType } from '../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { useNativeChatExplicitFileOpener } from '../native-chat/links/actions/use-native-chat-file-link-click'
import type { useBotGroupFileContexts } from './groups/BotGroupTranscriptOwner'
import type { BotGroupPoolFile } from './bot-group-file-pool'
import { BotGroupOutputFileContextMenu } from './BotGroupOutputFileContextMenu'

type FileContexts = ReturnType<typeof useBotGroupFileContexts>
type FileContext = FileContexts extends ReadonlyMap<string, infer Value> ? Value : never

function PoolFileRow({
  file,
  context,
  onReference,
  onPreview,
  onMenuOpenChange
}: {
  file: BotGroupPoolFile
  context: FileContext | null
  onReference: (path: string) => boolean
  onPreview: () => void
  onMenuOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const opener = useNativeChatExplicitFileOpener(context?.fileLinkContext ?? null)
  const href = createNativeChatFileHref(file.path, 'literal')
  const preview = (): void => {
    if (!opener) return
    onPreview()
    opener.open(href, { destination: opener.destinationFor(href) })
  }
  const copyPath = (): void => {
    void navigator.clipboard.writeText(file.path).then(
      () => toast.success(`已复制 ${file.name} 的完整路径`),
      () => toast.error('复制文件路径失败')
    )
  }
  return (
    <BotGroupOutputFileContextMenu
      file={{ path: file.path, name: file.name }}
      opener={opener}
      revealOwner={context?.runtimeContext.expectedExecutionHostId ?? 'unresolved'}
      onReference={onReference}
      onOpenChange={onMenuOpenChange}
    >
      <li
        data-native-chat-context-menu-ignore=""
        data-bot-file-pool-item={file.path}
        className="group flex items-start gap-1.5 rounded-lg px-2 py-2 transition-colors hover:bg-foreground/5"
      >
        <button
          type="button"
          onClick={preview}
          disabled={!opener}
          title={opener ? `在 Orca 中预览 ${file.path}` : '该 Agent 的文件上下文当前不可用'}
          className="flex min-w-0 flex-1 items-start gap-2 rounded-md text-left outline-none disabled:cursor-default"
        >
          <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-amber-500/10 text-amber-500">
            <FileText aria-hidden className="size-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-medium text-foreground">{file.name}</span>
            <span className="mt-0.5 flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground">
              <span className="truncate">{file.botName}</span>
              <span aria-hidden>·</span>
              <span className="shrink-0">{nativeChatFileType(file.path)}</span>
              <span aria-hidden>·</span>
              <span className="truncate" title={file.path}>
                {file.path}
              </span>
            </span>
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
          <button
            type="button"
            aria-label={`预览 ${file.name}`}
            title={opener ? '在 Orca 中预览' : '文件上下文不可用'}
            disabled={!opener}
            onClick={preview}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-35"
          >
            <Eye aria-hidden className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={`复制 ${file.name} 的路径`}
            title="复制完整路径"
            onClick={copyPath}
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
          >
            <Copy aria-hidden className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label={`引用 ${file.name}`}
            title="引用到输入框"
            onClick={() => {
              if (onReference(file.path)) onPreview()
            }}
            className="inline-flex h-6 items-center gap-0.5 rounded-md bg-amber-500/15 px-1.5 text-[10px] font-medium text-amber-600 transition-colors hover:bg-amber-500/25 dark:text-amber-300"
          >
            <AtSign aria-hidden className="size-3" />
            引用
          </button>
        </div>
      </li>
    </BotGroupOutputFileContextMenu>
  )
}

/** Every file delivered by this room's Agents: preview, copy its path, or reference it into the composer. */
export function BotGroupFilePool({
  files,
  contexts,
  onReference
}: {
  files: readonly BotGroupPoolFile[]
  contexts: FileContexts
  onReference: (path: string) => boolean
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const contextMenuOpenRef = useRef(false)
  const rightButtonUntilRef = useRef(0)
  const setContextMenuOpen = (next: boolean): void => {
    contextMenuOpenRef.current = next
    if (next) rightButtonUntilRef.current = Date.now() + 600
  }
  const changePopoverOpen = (next: boolean): void => {
    if (!next && (contextMenuOpenRef.current || Date.now() < rightButtonUntilRef.current)) {
      return
    }
    setOpen(next)
  }
  return (
    <Popover open={open} onOpenChange={changePopoverOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-bot-file-pool-trigger=""
          aria-label={`群文件池：${files.length} 个文件`}
          title="查看当前群所有 Agent 的输出文件"
          className="flex shrink-0 items-center gap-1 rounded-full border border-border/80 bg-background/80 px-2 py-0.5 text-[11px] leading-4 text-foreground hover:bg-foreground/5"
        >
          <Paperclip aria-hidden className="size-3" />
          文件池 <span className="font-semibold">{files.length}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="end"
        sideOffset={6}
        collisionPadding={8}
        tone="panel"
        className="w-[30rem] max-w-[calc(100vw-1rem)] p-0"
        onInteractOutside={(event) => {
          // The file context menu is portaled outside this popover; using it must not dismiss the pool.
          if (contextMenuOpenRef.current) event.preventDefault()
        }}
        onFocusOutside={(event) => {
          if (contextMenuOpenRef.current) event.preventDefault()
        }}
        onEscapeKeyDown={(event) => {
          if (contextMenuOpenRef.current) event.preventDefault()
        }}
      >
        <div
          data-bot-file-pool=""
          data-native-chat-context-menu-ignore=""
          onPointerDownCapture={(event) => {
            if (event.button === 2) rightButtonUntilRef.current = Date.now() + 600
          }}
          onContextMenuCapture={(event) => {
            rightButtonUntilRef.current = Date.now() + 600
            if (!(
              event.target instanceof Element && event.target.closest('[data-bot-file-pool-item]')
            )) {
              event.preventDefault()
            }
          }}
          className="flex max-h-[min(70vh,32rem)] w-full flex-col overflow-hidden rounded-[inherit]"
        >
          <div className="flex shrink-0 items-center gap-1.5 border-b border-border/60 bg-muted/20 px-3 py-2">
            <Paperclip aria-hidden className="size-3.5 text-amber-500" />
            <span className="text-xs font-semibold text-foreground">群文件池</span>
            <span className="rounded-full bg-foreground/10 px-1.5 text-[10px] tabular-nums text-muted-foreground">
              {files.length}
            </span>
            <span className="ml-auto text-[10px] text-muted-foreground">
              当前群所有 Agent 的输出文件
            </span>
          </div>
          {files.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 px-6 py-10 text-center">
              <Paperclip aria-hidden className="size-5 text-muted-foreground/60" />
              <p className="text-xs text-muted-foreground">这个群还没有 Agent 交付文件</p>
              <p className="text-[10px] text-muted-foreground/70">
                Agent 在最终回复中明确交付的文件会自动汇集到这里
              </p>
            </div>
          ) : (
            <ul className="scrollbar-sleek min-h-0 flex-1 space-y-0.5 overflow-y-auto p-1.5">
              {files.map((file) => (
                <PoolFileRow
                  key={file.path}
                  file={file}
                  context={contexts.get(file.botId) ?? null}
                  onReference={onReference}
                  onPreview={() => setOpen(false)}
                  onMenuOpenChange={setContextMenuOpen}
                />
              ))}
            </ul>
          )}
          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/60 bg-muted/15 px-3 py-1.5 text-[10px] leading-4 text-muted-foreground">
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <Eye aria-hidden className="size-3 shrink-0" />
              点击预览
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <Copy aria-hidden className="size-3 shrink-0" />
              复制路径
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <FolderOpen aria-hidden className="size-3 shrink-0" />
              右键：资源管理器
            </span>
            <span className="inline-flex items-center gap-1 whitespace-nowrap">
              <AtSign aria-hidden className="size-3 shrink-0" />
              引用到输入框
            </span>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
