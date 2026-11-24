import { create } from 'zustand'
import { readStored, writeStored } from '@/lib/storage'

/** How the sidebar lays out chats: one flat list by date, or nested under their projects. */
export type SessionGrouping = 'date' | 'project'

const GROUPING_KEY = 'agent-desk.sidebar.grouping'
const COLLAPSED_KEY = 'agent-desk.sidebar.collapsed-projects'

type SidebarPrefsState = {
  grouping: SessionGrouping
  /** Project ids folded shut in project grouping. */
  collapsedProjects: Set<string>
  setGrouping: (grouping: SessionGrouping) => void
  toggleProject: (projectId: string) => void
}

function readGrouping(): SessionGrouping {
  return readStored(GROUPING_KEY) === 'project' ? 'project' : 'date'
}

function readCollapsed(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(readStored(COLLAPSED_KEY) ?? '[]')
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Sidebar view preferences, remembered per browser. */
export const useSidebarPrefs = create<SidebarPrefsState>((set, get) => ({
  grouping: readGrouping(),
  collapsedProjects: readCollapsed(),
  setGrouping: (grouping) => {
    writeStored(GROUPING_KEY, grouping)
    set({ grouping })
  },
  toggleProject: (projectId) => {
    const next = new Set(get().collapsedProjects)
    if (next.has(projectId)) next.delete(projectId)
    else next.add(projectId)
    writeStored(COLLAPSED_KEY, JSON.stringify([...next]))
    set({ collapsedProjects: next })
  },
}))
