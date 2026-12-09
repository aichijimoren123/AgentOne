import { formatAge } from '@/lib/time'
import type { Session } from '@/types'

/** How the phone session list groups chats. Status puts working chats first. */
export type PhoneGroupBy = 'status' | 'workspace' | 'none'

export type PhoneSessionGroup = {
  id: string
  label: string
  sessions: Session[]
}

/** Newest first. The only order the session list offers. */
export function sortSessionsByUpdated(sessions: Session[]) {
  return [...sessions].sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title))
}

/** This host's sessions whose title or workspace name contains the query. An empty query keeps every session. */
export function filterSessionsByTitle(sessions: Session[], query: string) {
  const needle = query.trim().toLowerCase()
  const sorted = sortSessionsByUpdated(sessions)
  if (!needle) return sorted
  return sorted.filter(
    (session) => session.title.toLowerCase().includes(needle) || session.projectName.toLowerCase().includes(needle),
  )
}

/**
 * Groups one host's sessions. Status is Working then Settled. Workspace follows the newest chat
 * in each project. None is one flat list. Every group is newest first.
 */
export function groupPhoneSessions(sessions: Session[], groupBy: PhoneGroupBy): PhoneSessionGroup[] {
  const sorted = sortSessionsByUpdated(sessions)
  if (groupBy === 'none') return sorted.length ? [{ id: 'all', label: '', sessions: sorted }] : []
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
