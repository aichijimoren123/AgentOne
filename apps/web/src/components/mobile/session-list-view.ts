import { formatAge, groupByRecency } from '@/lib/time'
import type { Session } from '@/types'

/** How the phone session list groups chats. Status puts working chats first; Date matches the desktop sidebar. */
export type PhoneGroupBy = 'status' | 'workspace' | 'date' | 'none'

export const PHONE_GROUP_BYS: readonly PhoneGroupBy[] = ['status', 'workspace', 'date', 'none']

export function isPhoneGroupBy(value: unknown): value is PhoneGroupBy {
  return PHONE_GROUP_BYS.includes(value as PhoneGroupBy)
}

export type PhoneSessionGroup = {
  id: string
  label: string
  sessions: Session[]
}

/** Newest first. The only order the session list offers. */
export function sortSessionsByUpdated(sessions: Session[]) {
  return [...sessions].sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title))
}

/** This host's sessions whose title contains the query. An empty query keeps every session. */
export function filterSessionsByTitle(sessions: Session[], query: string) {
  const needle = query.trim().toLowerCase()
  const sorted = sortSessionsByUpdated(sessions)
  if (!needle) return sorted
  return sorted.filter((session) => session.title.toLowerCase().includes(needle))
}

/**
 * Groups one host's sessions. Status is Working then Settled. Workspace follows the newest chat
 * in each project. Date is Today, Last 7 Days, Last 30 Days, Older (the desktop sidebar's buckets).
 * None is one flat list. Every group is newest first.
 */
export function groupPhoneSessions(
  sessions: Session[],
  groupBy: PhoneGroupBy,
  now: number = Date.now(),
): PhoneSessionGroup[] {
  const sorted = sortSessionsByUpdated(sessions)
  if (groupBy === 'none') return sorted.length ? [{ id: 'all', label: '', sessions: sorted }] : []
  if (groupBy === 'date') {
    return groupByRecency(sorted, now).map((group) => ({ id: group.key, label: group.label, sessions: group.items }))
  }
  if (groupBy === 'workspace') {
    const groups = new Map<string, PhoneSessionGroup>()
    for (const session of sorted) {
      let group = groups.get(session.projectId)
      if (!group) {
        group = { id: session.projectId, label: session.projectName, sessions: [] }
        groups.set(session.projectId, group)
      }
      group.sessions.push(session)
    }
    return [...groups.values()]
  }
  const working = sorted.filter((session) => session.status === 'working')
  const settled = sorted.filter((session) => session.status !== 'working')
  const groups: PhoneSessionGroup[] = []
  if (working.length) groups.push({ id: 'working', label: 'Working', sessions: working })
  if (settled.length) groups.push({ id: 'settled', label: 'Settled', sessions: settled })
  return groups
}

/** Workspace name and updated time, in that order, leaving out whatever Customize hid. */
export function sessionSubtitle(session: Session, now: number, showWorkspace: boolean, showUpdated: boolean) {
  const parts: string[] = []
  if (showWorkspace && session.projectName) parts.push(session.projectName)
  if (showUpdated) parts.push(formatAge(session.updatedAt, now))
  return parts.join(' · ')
}
