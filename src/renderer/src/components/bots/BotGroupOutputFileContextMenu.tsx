import type { ReactNode } from 'react'
import { AtSign, Copy, Eye, FolderOpen, LocateFixed } from 'lucide-react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { LocalOnlyMenuHint } from '@/components/ui/local-only-menu-hint'
import { copyPathText } from '@/lib/clipboard/copy-path-text'
import {
  isRevealOrEditorOpenBlocked,
  type LocalPathOpenOwner
} from '@/lib/files/os-open/local-path-open-guard'
import {
  getRevealInFileManagerLabel,
  revealInFileManager
} from '@/lib/files/os-open/reveal-in-file-manager'
import { createNativeChatFileHref } from '../../../../shared/native-chat/file-access/native-chat-href-routing'
import type { NativeChatFileOpener } from '../native-chat/links/actions/use-native-chat-file-link-click'
import type { BotOutputFile } from './bot-output-files'

/** Right-click actions for one file an Agent delivered in its reply. */
export function BotGroupOutputFileContextMenu({
  file,
  opener,
  revealOwner,
  onReference,
  onLocate,
  onOpenChange,
  children
}: {
  file: BotOutputFile
  opener: NativeChatFileOpener | undefined
  revealOwner: LocalPathOpenOwner
  onReference?: (path: string) => boolean
  onLocate?: () => void
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}): React.JSX.Element {
  const revealBlocked = isRevealOrEditorOpenBlocked(revealOwner)
  const preview = (): void => {
    if (!opener) return
    const href = createNativeChatFileHref(file.path, 'literal')
    opener.open(href, { destination: opener.destinationFor(href) })
  }
  return (
    <ContextMenu onOpenChange={onOpenChange}>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent data-bot-output-file-menu="" className="w-60">
        <ContextMenuItem disabled={!opener} onSelect={preview}>
          <Eye />
          预览文件
        </ContextMenuItem>
        <ContextMenuItem
          disabled={revealBlocked}
          onSelect={() => void revealInFileManager(file.path, revealOwner)}
        >
          <FolderOpen />
          {getRevealInFileManagerLabel()}
          {revealBlocked ? <LocalOnlyMenuHint /> : null}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => void copyPathText(file.path)}>
          <Copy />
          复制完整路径
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => void copyPathText(file.name)}>
          <Copy />
          复制文件名
        </ContextMenuItem>
        <ContextMenuSeparator />
        {onReference ? (
          <ContextMenuItem onSelect={() => onReference(file.path)}>
            <AtSign />
            引用到输入框
          </ContextMenuItem>
        ) : null}
        {onLocate ? (
          <ContextMenuItem onSelect={onLocate}>
            <LocateFixed />
            定位到来源回复
          </ContextMenuItem>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  )
}
