export type BotGroupTaskCreatedTime = {
  label: string
  title: string
  dateTime: string
}

const pad = (value: number): string => String(value).padStart(2, '0')

/** Absolute local creation time for a task card; unlike reply clocks, old days always keep their full date. */
export function formatBotGroupTaskCreatedAt(createdAt: number): BotGroupTaskCreatedTime | null {
  if (!Number.isFinite(createdAt)) return null
  const date = new Date(createdAt)
  if (Number.isNaN(date.getTime())) return null
  const year = date.getFullYear()
  const month = pad(date.getMonth() + 1)
  const day = pad(date.getDate())
  const hours = pad(date.getHours())
  const minutes = pad(date.getMinutes())
  const seconds = pad(date.getSeconds())
  return {
    label: `${year}-${month}-${day} ${hours}:${minutes}`,
    title: `创建时间：${year}-${month}-${day} ${hours}:${minutes}:${seconds}`,
    dateTime: date.toISOString()
  }
}
