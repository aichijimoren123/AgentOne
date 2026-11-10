const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** Compact age for list rows: "now", "5m", "3h", "11d", "2mo", "1y". */
export function formatAge(timestamp: number, now: number) {
  const delta = Math.max(0, now - timestamp)
  if (delta < MINUTE) return 'now'
  if (delta < HOUR) return `${Math.floor(delta / MINUTE)}m`
  if (delta < DAY) return `${Math.floor(delta / HOUR)}h`
  const days = Math.floor(delta / DAY)
  if (days < 30) return `${days}d`
  if (days < 365) return `${Math.floor(days / 30)}mo`
  return `${Math.floor(days / 365)}y`
}

export type RecencyGroup<T> = {
  key: 'today' | 'month' | 'older'
  label: string
  items: T[]
}

/** Buckets items into Today / Last 30 Days / Older, dropping empty buckets. Keeps input order. */
export function groupByRecency<T extends { updatedAt: number }>(items: T[], now: number): RecencyGroup<T>[] {
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)
  const monthAgo = now - 30 * DAY
  const groups: RecencyGroup<T>[] = [
    { key: 'today', label: 'Today', items: [] },
    { key: 'month', label: 'Last 30 Days', items: [] },
    { key: 'older', label: 'Older', items: [] },
  ]
  for (const item of items) {
    if (item.updatedAt >= startOfToday) groups[0].items.push(item)
    else if (item.updatedAt >= monthAgo) groups[1].items.push(item)
    else groups[2].items.push(item)
  }
  return groups.filter((group) => group.items.length > 0)
}
