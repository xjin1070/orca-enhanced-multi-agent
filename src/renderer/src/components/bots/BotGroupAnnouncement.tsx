import { useEffect, useState } from 'react'
import {
  ChevronDown,
  FileArchive,
  FileText,
  Megaphone,
  Pencil,
  Upload,
  X,
  CheckCircle2
} from 'lucide-react'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/groups/bot-group'
import { collaborationActions, useBotGroupCollaboration } from './bot-group-collaboration-store'

type DraftFile = { name: string; mime: string; bytes: number; dataBase64: string }
async function fileToDraft(file: File): Promise<DraftFile> {
  if (file.size > 10_000_000) throw new Error(`${file.name} 超过 10 MB 单文件限制`)
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'))
    reader.readAsDataURL(file)
  })
  return {
    name: file.name,
    mime: file.type || 'application/octet-stream',
    bytes: file.size,
    dataBase64: dataUrl
  }
}

export function BotGroupAnnouncement({
  group,
  members
}: {
  group: BotGroup
  members: readonly Bot[]
}): React.JSX.Element {
  const { snapshot, error } = useBotGroupCollaboration(group)
  const announcement = snapshot.announcement
  const [expanded, setExpanded] = useState(true)
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [files, setFiles] = useState<DraftFile[]>([])
  const [localError, setLocalError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  useEffect(() => {
    if (!editing && announcement) {
      setTitle(announcement.title)
      setText(announcement.text)
    }
  }, [announcement, editing])
  const startEdit = () => {
    setTitle(announcement?.title ?? '本群公告')
    setText(announcement?.text ?? '')
    setFiles([])
    setLocalError(null)
    setEditing(true)
    setExpanded(true)
  }
  const publish = async () => {
    setSaving(true)
    setLocalError(null)
    const result = await collaborationActions.publishAnnouncement(group, {
      expectedVersion: announcement?.version ?? 0,
      title: title.trim() || '本群公告',
      text,
      attachments: files
    })
    setSaving(false)
    if (result) {
      setEditing(false)
      setFiles([])
    } else setLocalError('发布失败：公告可能已在其他窗口更新，请刷新后重试。')
  }
  return (
    <section
      data-bot-group-announcement=""
      className="mb-2 rounded-lg border border-amber-500/25 bg-amber-500/[0.04] text-xs"
    >
      <div className="flex items-center gap-1.5 px-2.5 py-2">
        <Megaphone className="size-3.5 shrink-0 text-amber-500" />
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="min-w-0 flex-1 text-left"
        >
          <span className="font-semibold text-foreground">群公告</span>
          {announcement ? (
            <span className="ml-1.5 text-[10px] text-muted-foreground">
              v{announcement.version} · {announcement.title}
            </span>
          ) : (
            <span className="ml-1.5 text-[10px] text-muted-foreground">尚未发布</span>
          )}
        </button>
        <button
          type="button"
          aria-label="编辑群公告"
          title="编辑并发布新版本"
          onClick={startEdit}
          className="rounded p-1 text-muted-foreground hover:bg-foreground/10"
        >
          <Pencil className="size-3" />
        </button>
        <button
          type="button"
          aria-label={expanded ? '收起群公告' : '展开群公告'}
          onClick={() => setExpanded(!expanded)}
          className="rounded p-1 text-muted-foreground hover:bg-foreground/10"
        >
          <ChevronDown className={`size-3 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {expanded ? (
        editing ? (
          <div className="space-y-2 border-t border-amber-500/20 px-2.5 py-2.5">
            <input
              aria-label="公告标题"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="公告标题"
              className="w-full rounded border border-border bg-background px-2 py-1.5 text-xs text-foreground outline-none"
            />
            <textarea
              aria-label="公告正文"
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="本群目标、边界、协作规则、交付要求…"
              className="min-h-36 w-full whitespace-pre-wrap rounded border border-border bg-background px-2 py-1.5 text-xs leading-5 text-foreground outline-none"
            />
            <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-border px-2 py-1 text-[11px] hover:bg-foreground/5">
              <Upload className="size-3" />
              添加附件（文字／图片／压缩包等）
              <input
                type="file"
                multiple
                className="hidden"
                onChange={(event) => {
                  const picked = Array.from(event.target.files ?? [])
                  void Promise.all(picked.map(fileToDraft))
                    .then((next) => setFiles((current) => [...current, ...next]))
                    .catch((reason) =>
                      setLocalError(reason instanceof Error ? reason.message : '读取附件失败')
                    )
                  event.target.value = ''
                }}
              />
            </label>
            {files.length ? (
              <ul className="space-y-1">
                {files.map((file, index) => (
                  <li
                    key={`${file.name}-${index}`}
                    className="flex items-center gap-1.5 rounded bg-background/60 px-1.5 py-1 text-[11px]"
                  >
                    <FileText className="size-3 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{file.name}</span>
                    <span className="text-[10px] text-muted-foreground">
                      {(file.bytes / 1024).toFixed(1)} KB
                    </span>
                    <button
                      type="button"
                      aria-label={`移除 ${file.name}`}
                      onClick={() =>
                        setFiles((current) => current.filter((_, position) => position !== index))
                      }
                    >
                      <X className="size-3" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {announcement?.attachments.length ? (
              <p className="text-[10px] text-muted-foreground">
                本版本原有附件 {announcement.attachments.length}{' '}
                个；发布新版本时会由下方新选择的附件替换。
              </p>
            ) : null}
            <div className="flex gap-1.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => void publish()}
                className="rounded bg-amber-500 px-2.5 py-1 text-[11px] font-medium text-zinc-950 disabled:opacity-50"
              >
                {saving
                  ? '正在发布…'
                  : announcement
                    ? `发布 v${announcement.version + 1}`
                    : '发布公告'}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setEditing(false)
                  setLocalError(null)
                }}
                className="rounded px-2 py-1 text-[11px] text-muted-foreground"
              >
                取消
              </button>
            </div>
            {localError ? (
              <p role="alert" className="text-[10px] text-rose-500">
                {localError}
              </p>
            ) : null}
          </div>
        ) : announcement ? (
          <div className="border-t border-amber-500/20 px-2.5 py-2.5">
            <h4 className="mb-1 text-xs font-semibold text-foreground">{announcement.title}</h4>
            {announcement.text ? (
              <div className="whitespace-pre-wrap break-words text-[11px] leading-5 text-foreground/90">
                {announcement.text}
              </div>
            ) : null}
            {announcement.attachments.length ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {announcement.attachments.map((file) =>
                  file.kind === 'image' ? (
                    <a
                      key={file.id}
                      href={`data:${file.mime};base64,${file.dataBase64}`}
                      target="_blank"
                      rel="noreferrer"
                      title={file.name}
                      className="block overflow-hidden rounded border border-border"
                    >
                      <img
                        src={`data:${file.mime};base64,${file.dataBase64}`}
                        alt={file.name}
                        className="max-h-24 max-w-36 object-cover"
                      />
                    </a>
                  ) : (
                    <a
                      key={file.id}
                      href={`data:${file.mime};base64,${file.dataBase64}`}
                      download={file.name}
                      title={`下载 ${file.name}`}
                      className="inline-flex max-w-44 items-center gap-1 rounded border border-border/70 bg-background/60 px-1.5 py-1 text-[10px] text-foreground hover:bg-background"
                    >
                      {file.kind === 'archive' ? (
                        <FileArchive className="size-3 shrink-0 text-amber-500" />
                      ) : (
                        <FileText className="size-3 shrink-0 text-muted-foreground" />
                      )}
                      <span className="min-w-0 truncate">{file.name}</span>
                      <span className="shrink-0 text-muted-foreground">
                        {(file.bytes / 1024).toFixed(1)} KB
                      </span>
                    </a>
                  )
                )}
              </div>
            ) : null}
            <div className="mt-2 border-t border-border/50 pt-1.5">
              <div className="mb-1 text-[10px] text-muted-foreground">
                成员阅读状态 · 公告 v{announcement.version}
              </div>
              <div className="flex flex-wrap gap-1">
                {members.map((member) => {
                  const read = snapshot.reads.find((row) => row.botId === member.id)?.version ?? 0
                  const current = read >= announcement.version
                  return (
                    <button
                      key={member.id}
                      type="button"
                      title={current ? `已读 v${read}` : `尚未记录 v${announcement.version} 阅读`}
                      onClick={() => {
                        if (!current)
                          void collaborationActions.acknowledgeAnnouncement(
                            group,
                            member.id,
                            announcement.version
                          )
                      }}
                      className={`inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] ${current ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}`}
                    >
                      {current ? <CheckCircle2 className="size-2.5" /> : null}
                      {member.name}
                    </button>
                  )
                })}
              </div>
            </div>
            <div className="mt-1.5 text-[9px] text-muted-foreground">
              发布于 {new Date(announcement.publishedAt).toLocaleString()} · 仅当前群可见
            </div>
          </div>
        ) : (
          <p className="border-t border-amber-500/20 px-2.5 py-2.5 text-[11px] leading-5 text-muted-foreground">
            这里可以放本群要做的任务、规则、项目边界、图片和任意附件。点右上角铅笔发布公告。
          </p>
        )
      ) : null}
      {error ? (
        <p role="alert" className="px-2.5 pb-2 text-[10px] text-rose-500">
          {error}
        </p>
      ) : null}
    </section>
  )
}
