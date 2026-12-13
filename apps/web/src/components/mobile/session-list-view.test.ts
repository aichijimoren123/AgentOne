import { expect, test } from 'bun:test'
import type { Session } from '@/types'
import { filterSessionsByTitle, groupPhoneSessions, sessionSubtitle } from './session-list-view'

function session(partial: Partial<Session> & Pick<Session, 'id' | 'title' | 'updatedAt'>): Session {
  return {
    projectId: 'p1',
    projectName: 'App',
    projectSlug: 'app',
    workspacePath: '/work/app',
    status: 'settled',
    createdAt: partial.updatedAt,
    wakeEnabled: true,
    approvalMode: 'ask',
    lastWakeAt: null,
    runKind: null,
    ...partial,
  }
}

const older = session({ id: 'old', title: 'Older chat', updatedAt: 100, projectId: 'p1', projectName: 'App' })
const newer = session({
  id: 'new',
  title: 'Newer chat',
  updatedAt: 300,
  projectId: 'p2',
  projectName: 'Web',
  status: 'working',
})
const middle = session({ id: 'mid', title: 'Middle chat', updatedAt: 200, projectId: 'p1', projectName: 'App' })

test('sessions sort by most recently updated and filter by title', () => {
  expect(filterSessionsByTitle([older, middle, newer], '').map((item) => item.id)).toEqual(['new', 'mid', 'old'])
  expect(filterSessionsByTitle([older, middle, newer], '  CHAT  ').map((item) => item.id)).toEqual([
    'new',
    'mid',
    'old',
  ])
  expect(filterSessionsByTitle([older, middle, newer], 'middle').map((item) => item.id)).toEqual(['mid'])
  expect(filterSessionsByTitle([older, middle, newer], 'missing')).toEqual([])
})

test('status grouping puts working chats first and workspace grouping follows the newest chat', () => {
  const byStatus = groupPhoneSessions([older, middle, newer], 'status')
  expect(byStatus.map((group) => group.label)).toEqual(['Working', 'Settled'])
  expect(byStatus[0]?.sessions.map((item) => item.id)).toEqual(['new'])
  expect(byStatus[1]?.sessions.map((item) => item.id)).toEqual(['mid', 'old'])

  const byWorkspace = groupPhoneSessions([older, middle, newer], 'workspace')
  expect(byWorkspace.map((group) => group.label)).toEqual(['Web', 'App'])
  expect(byWorkspace[1]?.sessions.map((item) => item.id)).toEqual(['mid', 'old'])

  const flat = groupPhoneSessions([older, newer], 'none')
  expect(flat).toEqual([{ id: 'all', label: '', sessions: [newer, older] }])
  expect(groupPhoneSessions([], 'status')).toEqual([])
})

test('the row subtitle keeps only the details Customize left on', () => {
  expect(sessionSubtitle(older, older.updatedAt + 5 * 60_000, true, true)).toBe('App · 5m')
  expect(sessionSubtitle(older, older.updatedAt, false, true)).toBe('now')
  expect(sessionSubtitle(older, older.updatedAt, true, false)).toBe('App')
  expect(sessionSubtitle(older, older.updatedAt, false, false)).toBe('')
})

test('date grouping uses the desktop buckets: Today, Last 7 Days, Last 30 Days, Older', () => {
  const now = new Date(2026, 4, 15, 12, 0).getTime()
  const day = 24 * 60 * 60_000
  const today = session({ id: 'today', title: 'Today', updatedAt: new Date(2026, 4, 15, 0, 5).getTime() })
  const yesterday = session({ id: 'yesterday', title: 'Yesterday', updatedAt: now - day })
  const lastMonth = session({ id: 'month', title: 'Month', updatedAt: now - 12 * day })
  const ancient = session({ id: 'ancient', title: 'Ancient', updatedAt: now - 90 * day })

  const byDate = groupPhoneSessions([ancient, lastMonth, today, yesterday], 'date', now)
  expect(byDate.map((group) => [group.id, group.label, group.sessions.map((item) => item.id)])).toEqual([
    ['today', 'Today', ['today']],
    ['week', 'Last 7 Days', ['yesterday']],
    ['month', 'Last 30 Days', ['month']],
    ['older', 'Older', ['ancient']],
  ])
  expect(groupPhoneSessions([yesterday], 'date', now).map((group) => group.label)).toEqual(['Last 7 Days'])
  expect(groupPhoneSessions([], 'date', now)).toEqual([])
})
