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
  key: 'today' | 'week' | 'month' | 'older'
  label: string
  items: T[]
}

/**
 * Buckets items into Today / Last 7 Days / Last 30 Days / Older, dropping empty buckets. Keeps input
 * order. Today starts at local midnight; the other windows count back from `now`.
 */
export function groupByRecency<T extends { updatedAt: number }>(items: T[], now: number): RecencyGroup<T>[] {
  const startOfToday = new Date(now).setHours(0, 0, 0, 0)
  const weekAgo = now - 7 * DAY
  const monthAgo = now - 30 * DAY
  const groups: RecencyGroup<T>[] = [
    { key: 'today', label: 'Today', items: [] },
    { key: 'week', label: 'Last 7 Days', items: [] },
    { key: 'month', label: 'Last 30 Days', items: [] },
    { key: 'older', label: 'Older', items: [] },
  ]
  for (const item of items) {
    if (item.updatedAt >= startOfToday) groups[0].items.push(item)
    else if (item.updatedAt >= weekAgo) groups[1].items.push(item)
    else if (item.updatedAt >= monthAgo) groups[2].items.push(item)
    else groups[3].items.push(item)
  }
  return groups.filter((group) => group.items.length > 0)
}

/** "just now", "5 minutes ago", "3 hours ago", else a date such as "Nov 3, 2026". */
export function formatRelative(timestamp: number, now = Date.now()) {
  const delta = Math.max(0, now - timestamp)
  if (delta < MINUTE) return 'just now'
  if (delta < HOUR) return plural(Math.floor(delta / MINUTE), 'minute')
  if (delta < DAY) return plural(Math.floor(delta / HOUR), 'hour')
  if (delta < 7 * DAY) return plural(Math.floor(delta / DAY), 'day')
  return new Date(timestamp).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function plural(n: number, unit: string) {
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`
}
