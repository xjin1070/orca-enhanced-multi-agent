export type ChatReplyTimeLabel = {
  label: string
  title: string
  dateTime: string
}

const pad = (value: number): string => String(value).padStart(2, '0')

/** Local wall-clock time for a settled reply. Same-day replies show HH:mm; older replies keep their date. */
export function formatChatReplyTime(at: number, now = Date.now()): ChatReplyTimeLabel | null {
  if (!Number.isFinite(at) || !Number.isFinite(now)) return null
  const date = new Date(at)
  const current = new Date(now)
  if (Number.isNaN(date.getTime()) || Number.isNaN(current.getTime())) return null
  const year = date.getFullYear()
  const month = pad(date.getMonth() + 1)
  const day = pad(date.getDate())
  const hours = pad(date.getHours())
  const minutes = pad(date.getMinutes())
  const seconds = pad(date.getSeconds())
  const sameDay =
    year === current.getFullYear() &&
    month === pad(current.getMonth() + 1) &&
    day === pad(current.getDate())
  const sameYear = year === current.getFullYear()
  return {
    label: sameDay
      ? `${hours}:${minutes}`
      : sameYear
        ? `${month}-${day} ${hours}:${minutes}`
        : `${year}-${month}-${day} ${hours}:${minutes}`,
    title: `回复时间：${year}-${month}-${day} ${hours}:${minutes}:${seconds}`,
    dateTime: date.toISOString()
  }
}
