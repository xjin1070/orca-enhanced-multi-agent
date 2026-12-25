/* eslint-disable max-lines -- Cohesive native prompt-library dialog; persistence and insertion logic live in prompt-shelf-store.ts. */
import { BookOpen, Check, Pencil, Pin, Plus, Search, Star, Trash2, Users, X } from 'lucide-react'
import { useEffect, useMemo, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useIntlLocale } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { GroupPromptTemplatesPanel } from './GroupPromptTemplatesPanel'
import { useGroupPromptTemplates } from './group-prompt-templates'
import {
  createPromptSnippet,
  filterPromptSnippets,
  insertPromptAtDraft,
  loadPromptShelf,
  orderedPromptSnippets,
  parsePromptTags,
  promptShelfTags,
  PROMPT_SHELF_LIMITS,
  savePromptShelf,
  updatePromptSnippet,
  type PromptSnippet,
  type PromptSnippetInput
} from './prompt-shelf-store'

export type PromptShelfInput = {
  value: string
  disabled: boolean
  selectionStart: number | null
  selectionEnd: number | null
  focus: () => void
  setSelectionRange: (start: number, end: number) => void
}

type Copy = {
  title: string
  subtitle: string
  trigger: string
  triggerAria: string
  search: string
  searchAria: string
  newPrompt: string
  allTags: string
  insert: string
  pin: string
  unpin: string
  edit: string
  delete: string
  close: string
  cancel: string
  save: string
  createTitle: string
  editTitle: string
  fieldTitle: string
  fieldContent: string
  fieldTags: string
  tagsHint: string
  tagsPlaceholder: string
  pinLabel: string
  pinDesc: string
  titleRequired: string
  contentRequired: string
  deleteConfirm: string
  confirmDelete: string
  emptyTitle: string
  emptyDesc: string
  emptyAction: string
  noResultsTitle: string
  noResultsDesc: string
  clearFilters: string
  footerLocal: string
  personalTab: string
  groupTab: string
  groupFooter: string
  warningStorage: string
  warningLoad: string
  toastInserted: string
  toastInsertFailed: string
  toastBusy: string
  saved: string
  morePinned: string
}

const COPY_ZH: Copy = {
  title: '提示词书架',
  subtitle: '把反复输入的话收进书架，需要时一键送入输入框。',
  trigger: '提示词书架',
  triggerAria: '打开提示词书架',
  search: '搜索标题、内容或标签…',
  searchAria: '搜索提示词',
  newPrompt: '新建提示词',
  allTags: '全部',
  insert: '插入',
  pin: '置顶',
  unpin: '取消置顶',
  edit: '编辑',
  delete: '删除',
  close: '关闭',
  cancel: '取消',
  save: '保存',
  createTitle: '新建提示词',
  editTitle: '编辑提示词',
  fieldTitle: '标题',
  fieldContent: '内容',
  fieldTags: '标签',
  tagsHint: '可选，最多 5 个',
  tagsPlaceholder: '用逗号分隔，例如：代码审查, 重构',
  pinLabel: '置顶提示词',
  pinDesc: '置顶后会排在书架前面，并以快捷标签出现在输入栏下方。',
  titleRequired: '请填写标题。',
  contentRequired: '请填写内容。',
  deleteConfirm: '删除这条提示词？',
  confirmDelete: '确认删除',
  emptyTitle: '书架还是空的',
  emptyDesc: '把反复输入的提示词存下来，下次点一下就能送进输入框。',
  emptyAction: '写下第一条',
  noResultsTitle: '没有找到匹配的提示词',
  noResultsDesc: '换个关键词，或清除筛选再看看。',
  clearFilters: '清除筛选',
  footerLocal: '仅保存在此设备 · 不上传',
  personalTab: '个人书架',
  groupTab: '本群模板',
  groupFooter: '本群共享 · 仅本群成员可见 · 成员只读使用',
  warningStorage: '无法写入本机存储，本次修改只在当前窗口有效。',
  warningLoad: '读取本机书架失败，已显示为空。',
  toastInserted: '已插入到输入框',
  toastInsertFailed: '草稿刚刚有变化，请重新打开书架再插入。',
  toastBusy: '输入框正在发送，请稍后再试。',
  saved: '提示词已保存',
  morePinned: '查看全部置顶提示词'
}
const COPY_EN: Copy = {
  title: 'Prompt shelf',
  subtitle: 'Keep the words you type again and again one click away from the composer.',
  trigger: 'Prompt shelf',
  triggerAria: 'Open Prompt shelf',
  search: 'Search titles, content, or tags…',
  searchAria: 'Search prompts',
  newPrompt: 'New prompt',
  allTags: 'All',
  insert: 'Insert',
  pin: 'Pin',
  unpin: 'Unpin',
  edit: 'Edit',
  delete: 'Delete',
  close: 'Close',
  cancel: 'Cancel',
  save: 'Save',
  createTitle: 'New prompt',
  editTitle: 'Edit prompt',
  fieldTitle: 'Title',
  fieldContent: 'Content',
  fieldTags: 'Tags',
  tagsHint: 'Optional, up to 5',
  tagsPlaceholder: 'Separate with commas, e.g. review, refactor',
  pinLabel: 'Pin this prompt',
  pinDesc: 'Pinned prompts move to the front and appear as shortcut chips below the composer.',
  titleRequired: 'Add a title.',
  contentRequired: 'Add some content.',
  deleteConfirm: 'Delete this prompt?',
  confirmDelete: 'Confirm delete',
  emptyTitle: 'Your shelf is empty',
  emptyDesc: 'Save a prompt you type often, then send it to the composer with one click.',
  emptyAction: 'Write the first one',
  noResultsTitle: 'No matching prompts',
  noResultsDesc: 'Try another keyword or clear the filters.',
  clearFilters: 'Clear filters',
  footerLocal: 'Stored only on this device · never uploaded',
  personalTab: 'Personal shelf',
  groupTab: 'Group templates',
  groupFooter: 'Shared with this group · visible to members · read-only for members',
  warningStorage: 'Local storage is unavailable; changes last only for this window.',
  warningLoad: 'Could not read the local shelf; showing an empty one.',
  toastInserted: 'Inserted into the draft',
  toastInsertFailed: 'The draft changed. Reopen the shelf and try again.',
  toastBusy: 'The composer is busy. Try again in a moment.',
  saved: 'Prompt saved',
  morePinned: 'Open the shelf to see all pinned prompts'
}

type DraftSnapshot = { draft: string; start: number; end: number }
type EditorState = {
  id: string | null
  title: string
  content: string
  tags: string
  pinned: boolean
}

function clampSelection(value: number | null | undefined, length: number): number {
  return Math.max(
    0,
    Math.min(length, typeof value === 'number' && Number.isFinite(value) ? value : length)
  )
}

export function PromptShelf({
  draft,
  disabled = false,
  busy = false,
  inputRef
}: {
  draft: string
  disabled?: boolean
  busy?: boolean
  inputRef: RefObject<PromptShelfInput | null>
}): React.JSX.Element {
  const locale = useIntlLocale()
  const copy = locale.toLocaleLowerCase().startsWith('en') ? COPY_EN : COPY_ZH
  const [initial] = useState(() => {
    try {
      return loadPromptShelf(window.localStorage)
    } catch {
      return { snippets: [] as PromptSnippet[], loadError: false, storageError: true }
    }
  })
  const [snippets, setSnippets] = useState<PromptSnippet[]>(initial.snippets)
  const [storageError, setStorageError] = useState(initial.storageError)
  const [loadError] = useState(initial.loadError)
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<DraftSnapshot | null>(null)
  const [query, setQuery] = useState('')
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [scope, setScope] = useState<'personal' | 'group'>('personal')
  const groupTemplates = useGroupPromptTemplates()

  useEffect(() => {
    if (!notice) {
      return
    }
    const timer = window.setTimeout(() => setNotice(null), 2800)
    return () => window.clearTimeout(timer)
  }, [notice])

  const tags = useMemo(() => promptShelfTags(snippets), [snippets])
  const visible = useMemo(
    () => filterPromptSnippets(snippets, query, tagFilter),
    [snippets, query, tagFilter]
  )
  const pinned = useMemo(
    () => orderedPromptSnippets(snippets).filter((snippet) => snippet.pinned),
    [snippets]
  )

  function commit(next: PromptSnippet[]): void {
    setSnippets(next)
    try {
      const saved = savePromptShelf(window.localStorage, next)
      setStorageError(!saved)
    } catch {
      setStorageError(true)
    }
  }

  function currentSnapshot(): DraftSnapshot {
    const input = inputRef.current
    const current = input?.value ?? draft
    return {
      draft: current,
      start: clampSelection(input?.selectionStart, current.length),
      end: clampSelection(input?.selectionEnd, current.length)
    }
  }

  function openShelf(): void {
    const next = currentSnapshot()
    if (next.end < next.start) {
      next.end = next.start
    }
    setSnapshot(next)
    setQuery('')
    setTagFilter(null)
    setEditor(null)
    setFormError(null)
    setConfirmId(null)
    setScope('personal')
    setOpen(true)
  }

  function closeShelf(): void {
    setOpen(false)
    setEditor(null)
    setConfirmId(null)
    setFormError(null)
  }

  function insertSnippet(snippet: { content: string }, requireSnapshot: boolean): boolean {
    const input = inputRef.current
    if (!input || input.disabled || disabled || busy) {
      setNotice(copy.toastBusy)
      return false
    }
    const current = input.value
    let from: number
    let to: number
    if (requireSnapshot) {
      if (!snapshot || current !== snapshot.draft) {
        setNotice(copy.toastInsertFailed)
        return false
      }
      from = snapshot.start
      to = snapshot.end
    } else {
      from = clampSelection(input.selectionStart, current.length)
      to = clampSelection(input.selectionEnd, current.length)
      if (to < from) {
        to = from
      }
    }
    const result = insertPromptAtDraft(current, snippet.content, from, to)
    input.value = result.draft
    input.setSelectionRange(result.caret, result.caret)
    input.focus()
    setNotice(copy.toastInserted)
    setOpen(false)
    setEditor(null)
    setConfirmId(null)
    return true
  }

  function startCreate(): void {
    setEditor({ id: null, title: '', content: '', tags: '', pinned: false })
    setFormError(null)
    setConfirmId(null)
  }

  function startEdit(snippet: PromptSnippet): void {
    setEditor({
      id: snippet.id,
      title: snippet.title,
      content: snippet.content,
      tags: snippet.tags.join(', '),
      pinned: snippet.pinned
    })
    setFormError(null)
    setConfirmId(null)
  }

  function saveEditor(): void {
    if (!editor) {
      return
    }
    if (!editor.title.trim()) {
      setFormError(copy.titleRequired)
      return
    }
    if (!editor.content.trim()) {
      setFormError(copy.contentRequired)
      return
    }
    const input: PromptSnippetInput = {
      title: editor.title,
      content: editor.content,
      tags: parsePromptTags(editor.tags),
      pinned: editor.pinned
    }
    try {
      const next = editor.id
        ? updatePromptSnippet(snippets, editor.id, input)
        : [...snippets, createPromptSnippet(input)]
      commit(next)
      setEditor(null)
      setFormError(null)
      setNotice(copy.saved)
    } catch {
      setFormError(copy.titleRequired)
    }
  }

  function togglePin(snippet: PromptSnippet): void {
    commit(
      updatePromptSnippet(snippets, snippet.id, {
        title: snippet.title,
        content: snippet.content,
        tags: snippet.tags,
        pinned: !snippet.pinned
      })
    )
    setConfirmId(null)
  }

  function removeSnippet(id: string): void {
    if (confirmId !== id) {
      setConfirmId(id)
      return
    }
    commit(snippets.filter((snippet) => snippet.id !== id))
    setConfirmId(null)
    if (
      tagFilter &&
      !nextTagsContain(
        snippets.filter((snippet) => snippet.id !== id),
        tagFilter
      )
    ) {
      setTagFilter(null)
    }
  }

  const pinnedOverflow = pinned.length > 2 ? pinned.length - 2 : 0
  const shortcuts = pinned.slice(0, 2)
  const footerCount =
    scope === 'group' && groupTemplates ? groupTemplates.templates.length : snippets.length
  const footerCountLabel = locale.toLocaleLowerCase().startsWith('en')
    ? `${footerCount} ${scope === 'group' ? `group template${footerCount === 1 ? '' : 's'}` : `prompt${footerCount === 1 ? '' : 's'}`}`
    : `${footerCount} 条${scope === 'group' ? '本群模板' : '提示词'}`

  return (
    <div data-prompt-shelf="" className="flex min-w-0 items-center gap-1">
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          data-prompt-shelf-trigger=""
          aria-label={copy.triggerAria}
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          onClick={openShelf}
          className="inline-flex h-5.5 shrink-0 items-center gap-1 rounded-md px-1.5 text-2xs text-chat-foreground-faint transition-colors hover:bg-foreground/5 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
        >
          <BookOpen aria-hidden className="size-3" />
          <span>{copy.trigger}</span>
          <span
            data-prompt-shelf-count=""
            className="rounded-full bg-foreground/10 px-1 text-[9px] leading-3.5 tabular-nums text-foreground/75"
          >
            {snippets.length}
          </span>
        </button>
        {shortcuts.map((snippet) => (
          <button
            key={snippet.id}
            type="button"
            data-prompt-shelf-shortcut={snippet.id}
            title={snippet.title}
            disabled={disabled}
            onClick={() => insertSnippet(snippet, false)}
            className="inline-flex h-5 max-w-28 items-center gap-1 rounded-md border border-amber-500/25 bg-amber-500/10 px-1.5 text-[10px] text-foreground/90 transition-colors hover:bg-amber-500/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Pin aria-hidden className="size-2.5 shrink-0 text-amber-500" />
            <span className="truncate">{snippet.title}</span>
          </button>
        ))}
        {pinnedOverflow > 0 ? (
          <button
            type="button"
            onClick={openShelf}
            title={copy.morePinned}
            className="h-5 rounded-md px-1 text-[10px] text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
          >
            +{pinnedOverflow}
          </button>
        ) : null}
        {notice ? (
          <span
            role="status"
            data-prompt-shelf-notice=""
            className={cn(
              'max-w-40 truncate text-[10px]',
              notice === copy.toastInserted || notice === copy.saved
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-amber-600 dark:text-amber-400'
            )}
          >
            {notice}
          </span>
        ) : null}
      </div>
      {open
        ? createPortal(
            <div
              data-prompt-shelf-modal=""
              className="fixed inset-0 z-[120] flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) {
                  closeShelf()
                }
              }}
            >
              <section
                role="dialog"
                aria-modal="true"
                aria-label={copy.title}
                className="flex max-h-[min(82vh,720px)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-2xl"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.stopPropagation()
                    if (editor) {
                      setEditor(null)
                    } else {
                      closeShelf()
                    }
                  }
                }}
              >
                <header className="flex items-start justify-between gap-3 border-b border-border/70 px-5 py-4">
                  <div className="min-w-0">
                    <h2 className="flex items-center gap-2 text-base font-semibold">
                      <BookOpen aria-hidden className="size-4 text-primary" />
                      {copy.title}
                    </h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">{copy.subtitle}</p>
                  </div>
                  <button
                    type="button"
                    data-prompt-shelf-close=""
                    aria-label={copy.close}
                    onClick={closeShelf}
                    className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <X aria-hidden className="size-4" />
                  </button>
                </header>
                {groupTemplates ? (
                  <div
                    role="tablist"
                    aria-label={copy.title}
                    className="flex items-center gap-1 border-b border-border/70 bg-muted/20 px-4 py-2"
                  >
                    <button
                      type="button"
                      role="tab"
                      data-prompt-shelf-tab="personal"
                      aria-selected={scope === 'personal'}
                      onClick={() => setScope('personal')}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
                        scope === 'personal'
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <BookOpen aria-hidden className="size-3.5" />
                      {copy.personalTab}
                      <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums">
                        {snippets.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      data-prompt-shelf-tab="group"
                      aria-selected={scope === 'group'}
                      onClick={() => setScope('group')}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors',
                        scope === 'group'
                          ? 'bg-background text-foreground shadow-xs'
                          : 'text-muted-foreground hover:text-foreground'
                      )}
                    >
                      <Users aria-hidden className="size-3.5" />
                      {copy.groupTab}
                      <span className="rounded-full bg-muted px-1.5 text-[10px] tabular-nums">
                        {groupTemplates.templates.length}
                      </span>
                    </button>
                  </div>
                ) : null}
                {scope === 'group' && groupTemplates ? (
                  <GroupPromptTemplatesPanel
                    templates={groupTemplates.templates}
                    canEdit={groupTemplates.canEdit}
                    onInsert={(template) => insertSnippet(template, true)}
                  />
                ) : !editor ? (
                  <>
                    <div className="space-y-2 border-b border-border/70 px-5 py-3">
                      <div className="flex items-center gap-2">
                        <label className="relative min-w-0 flex-1">
                          <Search
                            aria-hidden
                            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                          />
                          <input
                            data-prompt-shelf-search=""
                            type="search"
                            value={query}
                            onChange={(event) => setQuery(event.target.value)}
                            placeholder={copy.search}
                            aria-label={copy.searchAria}
                            className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-2.5 text-xs outline-none placeholder:text-muted-foreground focus:border-primary/60"
                            autoFocus
                          />
                        </label>
                        <button
                          type="button"
                          data-prompt-shelf-new=""
                          onClick={startCreate}
                          className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                        >
                          <Plus aria-hidden className="size-3.5" />
                          {copy.newPrompt}
                        </button>
                      </div>
                      {tags.length > 0 ? (
                        <div
                          className="flex flex-wrap items-center gap-1"
                          aria-label={copy.fieldTags}
                        >
                          <button
                            type="button"
                            onClick={() => setTagFilter(null)}
                            className={cn(
                              'rounded-full px-2 py-0.5 text-[11px]',
                              tagFilter === null
                                ? 'bg-foreground text-background'
                                : 'bg-muted text-muted-foreground hover:text-foreground'
                            )}
                          >
                            {copy.allTags}
                          </button>
                          {tags.map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => setTagFilter(tagFilter === tag ? null : tag)}
                              className={cn(
                                'rounded-full px-2 py-0.5 text-[11px]',
                                tagFilter === tag
                                  ? 'bg-foreground text-background'
                                  : 'bg-muted text-muted-foreground hover:text-foreground'
                              )}
                            >
                              #{tag}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    <div
                      data-prompt-shelf-list=""
                      className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 py-3"
                    >
                      {visible.length === 0 ? (
                        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-6 py-10 text-center">
                          <BookOpen aria-hidden className="mb-2 size-7 text-muted-foreground/60" />
                          <p className="text-sm font-medium">
                            {snippets.length === 0 ? copy.emptyTitle : copy.noResultsTitle}
                          </p>
                          <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                            {snippets.length === 0 ? copy.emptyDesc : copy.noResultsDesc}
                          </p>
                          {snippets.length === 0 ? (
                            <button
                              type="button"
                              onClick={startCreate}
                              className="mt-3 rounded-lg bg-primary px-3 py-1.5 text-xs text-primary-foreground"
                            >
                              {copy.emptyAction}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => {
                                setQuery('')
                                setTagFilter(null)
                              }}
                              className="mt-3 rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-muted"
                            >
                              {copy.clearFilters}
                            </button>
                          )}
                        </div>
                      ) : (
                        visible.map((snippet) => (
                          <article
                            key={snippet.id}
                            data-prompt-shelf-item={snippet.id}
                            className="rounded-xl border border-border/80 bg-background/60 p-3"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <h3 className="flex items-center gap-1.5 text-sm font-medium">
                                  {snippet.pinned ? (
                                    <Star
                                      aria-hidden
                                      className="size-3 shrink-0 fill-amber-400 text-amber-500"
                                    />
                                  ) : null}
                                  <span className="truncate">{snippet.title}</span>
                                </h3>
                                <p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">
                                  {snippet.content}
                                </p>
                                {snippet.tags.length > 0 ? (
                                  <div className="mt-1.5 flex flex-wrap gap-1">
                                    {snippet.tags.map((tag) => (
                                      <span
                                        key={tag}
                                        className="rounded-full bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground"
                                      >
                                        #{tag}
                                      </span>
                                    ))}
                                  </div>
                                ) : null}
                              </div>
                              <button
                                type="button"
                                data-prompt-shelf-insert={snippet.id}
                                onClick={() => insertSnippet(snippet, true)}
                                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                              >
                                <Check aria-hidden className="size-3" />
                                {copy.insert}
                              </button>
                            </div>
                            <div className="mt-2 flex flex-wrap items-center justify-end gap-1 border-t border-border/50 pt-2">
                              <button
                                type="button"
                                aria-label={snippet.pinned ? copy.unpin : copy.pin}
                                onClick={() => togglePin(snippet)}
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                              >
                                <Pin
                                  aria-hidden
                                  className={cn(
                                    'size-3',
                                    snippet.pinned && 'fill-amber-400 text-amber-500'
                                  )}
                                />
                                {snippet.pinned ? copy.unpin : copy.pin}
                              </button>
                              <button
                                type="button"
                                aria-label={copy.edit}
                                onClick={() => startEdit(snippet)}
                                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                              >
                                <Pencil aria-hidden className="size-3" />
                                {copy.edit}
                              </button>
                              <button
                                type="button"
                                aria-label={
                                  confirmId === snippet.id ? copy.confirmDelete : copy.delete
                                }
                                onClick={() => removeSnippet(snippet.id)}
                                className={cn(
                                  'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px]',
                                  confirmId === snippet.id
                                    ? 'bg-destructive text-white hover:bg-destructive/90'
                                    : 'text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
                                )}
                              >
                                <Trash2 aria-hidden className="size-3" />
                                {confirmId === snippet.id ? copy.confirmDelete : copy.delete}
                              </button>
                            </div>
                          </article>
                        ))
                      )}
                    </div>
                  </>
                ) : (
                  <form
                    className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4"
                    onSubmit={(event) => {
                      event.preventDefault()
                      saveEditor()
                    }}
                  >
                    <h3 className="text-sm font-semibold">
                      {editor.id ? copy.editTitle : copy.createTitle}
                    </h3>
                    <label className="block space-y-1">
                      <span className="text-xs font-medium">{copy.fieldTitle}</span>
                      <input
                        data-prompt-shelf-title=""
                        value={editor.title}
                        maxLength={PROMPT_SHELF_LIMITS.title}
                        onChange={(event) => setEditor({ ...editor, title: event.target.value })}
                        autoFocus
                        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm outline-none focus:border-primary/60"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-xs font-medium">{copy.fieldContent}</span>
                      <textarea
                        data-prompt-shelf-content=""
                        value={editor.content}
                        maxLength={PROMPT_SHELF_LIMITS.content}
                        onChange={(event) => setEditor({ ...editor, content: event.target.value })}
                        rows={6}
                        className="w-full resize-y rounded-lg border border-border bg-background px-2.5 py-2 text-sm leading-6 outline-none focus:border-primary/60"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="flex items-center justify-between text-xs font-medium">
                        <span>{copy.fieldTags}</span>
                        <span className="font-normal text-muted-foreground">{copy.tagsHint}</span>
                      </span>
                      <input
                        data-prompt-shelf-tags=""
                        value={editor.tags}
                        onChange={(event) => setEditor({ ...editor, tags: event.target.value })}
                        placeholder={copy.tagsPlaceholder}
                        className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm outline-none placeholder:text-muted-foreground focus:border-primary/60"
                      />
                    </label>
                    <label className="flex items-start gap-2 rounded-lg border border-border/70 p-2.5">
                      <input
                        type="checkbox"
                        checked={editor.pinned}
                        onChange={(event) => setEditor({ ...editor, pinned: event.target.checked })}
                        className="mt-0.5"
                      />
                      <span>
                        <span className="block text-xs font-medium">{copy.pinLabel}</span>
                        <span className="block text-[11px] text-muted-foreground">
                          {copy.pinDesc}
                        </span>
                      </span>
                    </label>
                    {formError ? (
                      <p role="alert" className="text-xs text-destructive">
                        {formError}
                      </p>
                    ) : null}
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditor(null)
                          setFormError(null)
                        }}
                        className="rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-muted"
                      >
                        {copy.cancel}
                      </button>
                      <button
                        type="submit"
                        data-prompt-shelf-save=""
                        className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                      >
                        {copy.save}
                      </button>
                    </div>
                  </form>
                )}
                <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 px-5 py-2.5 text-[11px] text-muted-foreground">
                  <span>{footerCountLabel}</span>
                  <span>{scope === 'group' ? copy.groupFooter : copy.footerLocal}</span>
                </footer>
                {scope === 'personal' && (loadError || storageError) ? (
                  <p
                    role="alert"
                    className="border-t border-amber-500/20 bg-amber-500/10 px-5 py-2 text-[11px] text-amber-700 dark:text-amber-300"
                  >
                    {loadError ? copy.warningLoad : copy.warningStorage}
                  </p>
                ) : null}
                {notice ? (
                  <p
                    role="status"
                    className="border-t border-border/70 px-5 py-2 text-[11px] text-muted-foreground"
                  >
                    {notice}
                  </p>
                ) : null}
              </section>
            </div>,
            document.body
          )
        : null}
    </div>
  )
}

function nextTagsContain(snippets: readonly PromptSnippet[], tag: string): boolean {
  return snippets.some((snippet) => snippet.tags.includes(tag))
}
