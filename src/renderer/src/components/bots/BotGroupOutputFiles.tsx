import { Paperclip } from 'lucide-react'
import { NativeChatFileCard } from '../native-chat/files/NativeChatFileCard'
import { nativeChatFileType } from '../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import type { NativeChatFileOpener } from '../native-chat/links/actions/use-native-chat-file-link-click'
import { createNativeChatFileHref } from '../../../../shared/native-chat/file-access/native-chat-href-routing'
import type { BotOutputFile } from './bot-output-files'
import type { LocalPathOpenOwner } from '@/lib/files/os-open/local-path-open-guard'
import { BotGroupOutputFileContextMenu } from './BotGroupOutputFileContextMenu'

/** Delivered files mentioned by a finished Bot reply, shown as native chat file cards under the answer. */
export function BotGroupOutputFiles({
  files,
  opener,
  revealOwner = 'unresolved',
  onReference,
  onLocate
}: {
  files: readonly BotOutputFile[]
  /** The member's own file-link context; when absent cards stay visible but inert. */
  opener: NativeChatFileOpener | undefined
  revealOwner?: LocalPathOpenOwner
  onReference?: (path: string) => boolean
  onLocate?: () => void
}): React.JSX.Element | null {
  if (files.length === 0) return null
  return (
    <div
      role="group"
      aria-label="本条输出提到的文件"
      data-bot-group-output-files=""
      data-bot-tour="output-files"
      className="flex flex-wrap items-center gap-2 pt-1"
    >
      <span className="flex w-full items-center gap-1 text-[11px] font-medium text-muted-foreground">
        <Paperclip aria-hidden className="size-3" />
        输出中的文件 · {files.length}
      </span>
      {files.map((file) => {
        const href = createNativeChatFileHref(file.path, 'literal')
        const action = opener
          ? {
              label: `预览 ${file.name}`,
              tooltip: `在 Orca 中打开 ${file.path}`,
              onOpen: () => opener.open(href, { destination: opener.destinationFor(href) })
            }
          : null
        return (
          <BotGroupOutputFileContextMenu
            key={file.path}
            file={file}
            opener={opener}
            revealOwner={revealOwner}
            onReference={onReference}
            onLocate={onLocate}
          >
            <span data-native-chat-context-menu-ignore="" className="inline-flex max-w-full">
              <NativeChatFileCard
                variant="card"
                path={file.path}
                name={file.name}
                meta={`${nativeChatFileType(file.path)}${opener ? ' · 点击预览' : ' · 文件'}`}
                action={action}
              />
            </span>
          </BotGroupOutputFileContextMenu>
        )
      })}
    </div>
  )
}
