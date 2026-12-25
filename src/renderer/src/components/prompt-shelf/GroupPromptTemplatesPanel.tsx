/* eslint-disable max-lines -- One cohesive group-template panel; shared store and context live in sibling modules. */
import { Check, LockKeyhole, Pencil, Pin, Plus, Search, Star, Trash2, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { BotGroupPromptTemplate } from '../../../../shared/bots/bot-group-collaboration'
import { useIntlLocale } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { useGroupPromptTemplates } from './group-prompt-templates'
import {
  filterPromptSnippets,
  parsePromptTags,
  promptShelfTags,
  PROMPT_SHELF_LIMITS
} from './prompt-shelf-store'

type GroupCopy = {
  ownerHint: string
  memberHint: string
  readonly: string
  newTemplate: string
  search: string
  all: string
  insert: string
  pin: string
  unpin: string
  edit: string
  delete: string
  confirmDelete: string
  createTitle: string
  editTitle: string
  title: string
  content: string
  tags: string
  tagsHint: string
  tagsPlaceholder: string
  pinLabel: string
  pinDesc: string
  cancel: string
  save: string
  saving: string
  titleRequired: string
  contentRequired: string
  saveFailed: string
  saved: string
  deleted: string
  emptyTitle: string
  emptyDesc: string
  emptyAction: string
  noResultsTitle: string
  noResultsDesc: string
  clear: string
}

const ZH: GroupCopy = {
  ownerHint: '由群主人维护，本群成员只读可见。',
  memberHint: '本群专用模板由群主人维护，成员只读并可直接插入自己的草稿。',
  readonly: '只读',
  newTemplate: '新建模板',
  search: '搜索本群模板…',
  all: '全部',
  insert: '插入',
  pin: '置顶',
  unpin: '取消置顶',
  edit: '编辑',
  delete: '删除',
  confirmDelete: '确认删除',
  createTitle: '新建本群模板',
  editTitle: '编辑本群模板',
  title: '标题',
  content: '内容',
  tags: '标签',
  tagsHint: '可选，最多 5 个',
  tagsPlaceholder: '用逗号分隔，例如：本群规范, 交付',
  pinLabel: '在本群置顶',
  pinDesc: '置顶模板会排在本群模板列表前面。',
  cancel: '取消',
  save: '保存到本群',
  saving: '保存中…',
  titleRequired: '请填写模板标题。',
  contentRequired: '请填写模板内容。',
  saveFailed: '保存失败，模板可能已被更新，请重试。',
  saved: '本群模板已保存',
  deleted: '本群模板已删除',
  emptyTitle: '本群还没有共享模板',
  emptyDesc: '主人可以在这里维护本群专用提示词，成员只能查看和插入，不能修改。',
  emptyAction: '新建第一条模板',
  noResultsTitle: '没有匹配的本群模板',
  noResultsDesc: '换个关键词，或清除筛选。',
  clear: '清除筛选'
}

const EN: GroupCopy = {
  ownerHint: 'Maintained by the group owner; members can read and insert but never edit.',
  memberHint:
    'Group templates are maintained by the owner. Members can read and insert them into their own draft.',
  readonly: 'Read only',
  newTemplate: 'New template',
  search: 'Search group templates…',
  all: 'All',
  insert: 'Insert',
  pin: 'Pin',
  unpin: 'Unpin',
  edit: 'Edit',
  delete: 'Delete',
  confirmDelete: 'Confirm delete',
  createTitle: 'New group template',
  editTitle: 'Edit group template',
  title: 'Title',
  content: 'Content',
  tags: 'Tags',
  tagsHint: 'Optional, up to 5',
  tagsPlaceholder: 'Separate with commas, e.g. group rules, delivery',
  pinLabel: 'Pin in this group',
  pinDesc: 'Pinned templates appear first in the group template list.',
  cancel: 'Cancel',
  save: 'Save to group',
  saving: 'Saving…',
  titleRequired: 'Add a template title.',
  contentRequired: 'Add template content.',
  saveFailed: 'Save failed. The template may have changed; try again.',
  saved: 'Group template saved',
  deleted: 'Group template deleted',
  emptyTitle: 'No shared templates in this group yet',
  emptyDesc:
    'The owner can maintain reusable prompts for this group. Members can only view and insert them.',
  emptyAction: 'Create the first template',
  noResultsTitle: 'No matching group templates',
  noResultsDesc: 'Try another keyword or clear the filters.',
  clear: 'Clear filters'
}

type GroupEditorState = {
  templateId: string | null
  revision: number | null
  title: string
  content: string
  tags: string
  pinned: boolean
}

export function GroupPromptTemplatesPanel({
  templates,
  canEdit,
  onInsert
}: {
  templates: readonly BotGroupPromptTemplate[]
  canEdit: boolean
  onInsert: (template: BotGroupPromptTemplate) => void
}): React.JSX.Element {
  const locale = useIntlLocale()
  const copy = locale.toLocaleLowerCase().startsWith('en') ? EN : ZH
  const group = useGroupPromptTemplates()
  const [query, setQuery] = useState('')
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [editor, setEditor] = useState<GroupEditorState | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const tags = useMemo(() => promptShelfTags(templates), [templates])
  const visible = useMemo(
    () => filterPromptSnippets(templates, query, tagFilter),
    [templates, query, tagFilter]
  )

  function startCreate(): void {
    setEditor({ templateId: null, revision: null, title: '', content: '', tags: '', pinned: false })
    setFormError(null)
    setConfirmId(null)
  }

  function startEdit(template: BotGroupPromptTemplate): void {
    setEditor({
      templateId: template.id,
      revision: template.revision,
      title: template.title,
      content: template.content,
      tags: template.tags.join(', '),
      pinned: template.pinned
    })
    setFormError(null)
    setConfirmId(null)
  }

  async function saveEditor(): Promise<void> {
    if (!editor || !group || !canEdit || saving) {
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
    setSaving(true)
    const ok = await group.save({
      ...(editor.templateId
        ? { templateId: editor.templateId, expectedRevision: editor.revision ?? undefined }
        : {}),
      title: editor.title,
      content: editor.content,
      tags: parsePromptTags(editor.tags),
      pinned: editor.pinned
    })
    setSaving(false)
    if (!ok) {
      setFormError(copy.saveFailed)
      return
    }
    setEditor(null)
    setFormError(null)
    setNotice(copy.saved)
  }

  async function togglePin(template: BotGroupPromptTemplate): Promise<void> {
    if (!group || !canEdit || saving) {
      return
    }
    setSaving(true)
    const ok = await group.save({
      templateId: template.id,
      expectedRevision: template.revision,
      title: template.title,
      content: template.content,
      tags: template.tags,
      pinned: !template.pinned
    })
    setSaving(false)
    setConfirmId(null)
    setNotice(ok ? copy.saved : copy.saveFailed)
  }

  async function removeTemplate(template: BotGroupPromptTemplate): Promise<void> {
    if (!group || !canEdit || saving) {
      return
    }
    if (confirmId !== template.id) {
      setConfirmId(template.id)
      return
    }
    setSaving(true)
    const ok = await group.remove(template.id, template.revision)
    setSaving(false)
    setConfirmId(null)
    setNotice(ok ? copy.deleted : copy.saveFailed)
  }

  return (
    <div data-group-templates-panel="" className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-start gap-2 border-b border-border/70 bg-muted/15 px-5 py-2.5 text-[11px] text-muted-foreground">
        {canEdit ? (
          <Users aria-hidden className="mt-0.5 size-3.5 shrink-0 text-primary" />
        ) : (
          <LockKeyhole aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 flex-1">{canEdit ? copy.ownerHint : copy.memberHint}</span>
        {!canEdit ? (
          <span
            data-group-templates-readonly=""
            className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px]"
          >
            {copy.readonly}
          </span>
        ) : null}
      </div>
      {!editor ? (
        <>
          <div className="space-y-2 border-b border-border/70 px-5 py-3">
            <div className="flex items-center gap-2">
              <label className="relative min-w-0 flex-1">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  data-group-templates-search=""
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={copy.search}
                  aria-label={copy.search}
                  className="h-8 w-full rounded-lg border border-border bg-background pl-8 pr-2.5 text-xs outline-none placeholder:text-muted-foreground focus:border-primary/60"
                />
              </label>
              {canEdit ? (
                <button
                  type="button"
                  data-group-templates-new=""
                  onClick={startCreate}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                >
                  <Plus aria-hidden className="size-3.5" />
                  {copy.newTemplate}
                </button>
              ) : null}
            </div>
            {tags.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1" aria-label={copy.tags}>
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
                  {copy.all}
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
            data-group-templates-list=""
            className="min-h-0 flex-1 space-y-2 overflow-y-auto px-5 py-3"
          >
            {visible.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border px-6 py-10 text-center">
                <Users aria-hidden className="mb-2 size-7 text-muted-foreground/60" />
                <p className="text-sm font-medium">
                  {templates.length === 0 ? copy.emptyTitle : copy.noResultsTitle}
                </p>
                <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                  {templates.length === 0 ? copy.emptyDesc : copy.noResultsDesc}
                </p>
                {templates.length === 0 && canEdit ? (
                  <button
                    type="button"
                    onClick={startCreate}
                    className="mt-3 rounded-lg bg-primary px-3 py-1.5 text-xs text-primary-foreground"
                  >
                    {copy.emptyAction}
                  </button>
                ) : templates.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('')
                      setTagFilter(null)
                    }}
                    className="mt-3 rounded-lg border border-border px-3 py-1.5 text-xs hover:bg-muted"
                  >
                    {copy.clear}
                  </button>
                ) : null}
              </div>
            ) : (
              visible.map((template) => (
                <article
                  key={template.id}
                  data-group-template-item={template.id}
                  className="rounded-xl border border-border/80 bg-background/60 p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <h3 className="flex items-center gap-1.5 text-sm font-medium">
                        {template.pinned ? (
                          <Star
                            aria-hidden
                            className="size-3 shrink-0 fill-amber-400 text-amber-500"
                          />
                        ) : null}
                        <span className="truncate">{template.title}</span>
                      </h3>
                      <p className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-xs leading-5 text-muted-foreground">
                        {template.content}
                      </p>
                      {template.tags.length > 0 ? (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {template.tags.map((tag) => (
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
                      data-group-template-insert={template.id}
                      onClick={() => onInsert(template)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-primary px-2.5 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90"
                    >
                      <Check aria-hidden className="size-3" />
                      {copy.insert}
                    </button>
                  </div>
                  {canEdit ? (
                    <div className="mt-2 flex flex-wrap items-center justify-end gap-1 border-t border-border/50 pt-2">
                      <button
                        type="button"
                        data-group-template-pin={template.id}
                        aria-label={template.pinned ? copy.unpin : copy.pin}
                        disabled={saving}
                        onClick={() => void togglePin(template)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                      >
                        <Pin
                          aria-hidden
                          className={cn(
                            'size-3',
                            template.pinned && 'fill-amber-400 text-amber-500'
                          )}
                        />
                        {template.pinned ? copy.unpin : copy.pin}
                      </button>
                      <button
                        type="button"
                        data-group-template-edit={template.id}
                        aria-label={copy.edit}
                        disabled={saving}
                        onClick={() => startEdit(template)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
                      >
                        <Pencil aria-hidden className="size-3" />
                        {copy.edit}
                      </button>
                      <button
                        type="button"
                        data-group-template-delete={template.id}
                        aria-label={confirmId === template.id ? copy.confirmDelete : copy.delete}
                        disabled={saving}
                        onClick={() => void removeTemplate(template)}
                        className={cn(
                          'inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] disabled:opacity-50',
                          confirmId === template.id
                            ? 'bg-destructive text-white hover:bg-destructive/90'
                            : 'text-muted-foreground hover:bg-destructive/10 hover:text-destructive'
                        )}
                      >
                        <Trash2 aria-hidden className="size-3" />
                        {confirmId === template.id ? copy.confirmDelete : copy.delete}
                      </button>
                    </div>
                  ) : null}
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
            void saveEditor()
          }}
        >
          <h3 className="text-sm font-semibold">
            {editor.templateId ? copy.editTitle : copy.createTitle}
          </h3>
          <label className="block space-y-1">
            <span className="text-xs font-medium">{copy.title}</span>
            <input
              data-group-template-title=""
              value={editor.title}
              maxLength={PROMPT_SHELF_LIMITS.title}
              onChange={(event) => setEditor({ ...editor, title: event.target.value })}
              autoFocus
              className="h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm outline-none focus:border-primary/60"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-medium">{copy.content}</span>
            <textarea
              data-group-template-content=""
              value={editor.content}
              maxLength={PROMPT_SHELF_LIMITS.content}
              onChange={(event) => setEditor({ ...editor, content: event.target.value })}
              rows={6}
              className="w-full resize-y rounded-lg border border-border bg-background px-2.5 py-2 text-sm leading-6 outline-none focus:border-primary/60"
            />
          </label>
          <label className="block space-y-1">
            <span className="flex items-center justify-between text-xs font-medium">
              <span>{copy.tags}</span>
              <span className="font-normal text-muted-foreground">{copy.tagsHint}</span>
            </span>
            <input
              data-group-template-tags=""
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
              <span className="block text-[11px] text-muted-foreground">{copy.pinDesc}</span>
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
              data-group-template-save=""
              disabled={saving}
              className="rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {saving ? copy.saving : copy.save}
            </button>
          </div>
        </form>
      )}
      {notice ? (
        <p
          role="status"
          data-group-templates-notice=""
          className="border-t border-border/70 px-5 py-2 text-[11px] text-muted-foreground"
        >
          {notice}
        </p>
      ) : null}
    </div>
  )
}
