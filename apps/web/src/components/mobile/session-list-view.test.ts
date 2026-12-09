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

test('sessions sort by most recently updated and filter by title or workspace', () => {
  expect(filterSessionsByTitle([older, middle, newer], '').map((item) => item.id)).toEqual(['new', 'mid', 'old'])
  expect(filterSessionsByTitle([older, middle, newer], '  CHAT  ').map((item) => item.id)).toEqual([
    'new',
    'mid',
    'old',
  ])
  expect(filterSessionsByTitle([older, middle, newer], 'middle').map((item) => item.id)).toEqual(['mid'])
  expect(filterSessionsByTitle([older, middle, newer], 'web').map((item) => item.id)).toEqual(['new'])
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
