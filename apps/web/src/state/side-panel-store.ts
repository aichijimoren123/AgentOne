import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { localId } from '@/lib/id'
import { readStored, writeStored } from '@/lib/storage'
import type { PanelScope } from '@/api/endpoints'
import type { ChangeMode } from '@/types'

/**
 * The right side panel's tabs, kept per project (and per terminal on a hub): which tabs are open,
 * each tab's back/forward history, the file tree's open folders, and recently opened files.
 * Remembered in localStorage so a reload comes back to the same tabs.
 */

export type PanelTool = 'files' | 'terminal' | 'changes' | 'side-chat'

/** Project tools survive reloads. Side Chat is opened in the context of a chat, not a project. */
export const PANEL_TOOLS: readonly PanelTool[] = ['files', 'terminal', 'changes']

function isOffered(tool: unknown): tool is PanelTool {
  return PANEL_TOOLS.includes(tool as PanelTool)
}

/** What a tab shows: the Files home or one file. Other tools have a single page. */
export type PanelPage = { kind: 'home' } | { kind: 'file'; path: string; focus?: LineFocus }

/** A line to bring into view and mark; `nonce` makes the same line count again. */
export type LineFocus = { line: number; nonce: number }

export type PanelTab = {
  id: string
  tool: PanelTool
  history: PanelPage[]
  /** The page shown, an index into `history`. */
  index: number
  /** A terminal tab: the shell on the server it shows. */
  shellId?: string
  /** A Changes tab: which changes it shows, and a file to scroll to. */
  changes?: ChangesView
}

/** What a Changes tab shows: one cut of the project's changes, and maybe a file to bring into view. */
export type ChangesView = {
  mode: ChangeMode
  /** `turn` mode: the chat and the user message starting the turn; `last` for the latest one. */
  sessionId?: string
  turnId?: string
  /** Scroll to and open this file (repository-relative); `nonce` makes the same file count again. */
  focus?: { path: string; nonce: number }
}

export type ProjectPanel = {
  tabs: PanelTab[]
  activeTabId: string | null
  /** Folders open in the file tree, relative to the project. */
  expanded: string[]
  /** Recently opened files, newest first. */
  recents: string[]
  treeVisible: boolean
}

const MAX_RECENTS = 10
const MAX_HISTORY = 50
const HOME: PanelPage = { kind: 'home' }

const EMPTY: ProjectPanel = { tabs: [], activeTabId: null, expanded: [], recents: [], treeVisible: true }

export function emptyPanel(): ProjectPanel {
  return EMPTY
}

/** The page a tab shows now. */
export function currentPage(tab: PanelTab): PanelPage {
  return tab.history[tab.index] ?? HOME
}

/** The folders that hold `path`, outermost first: `a/b/c.ts` → `a`, `a/b`. */
export function ancestors(path: string) {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_, i) => parts.slice(0, i + 1).join('/'))
}

type OpenOptions = {
  /** Always in a new tab (⌘-click). */
  newTab?: boolean
  /** Scroll to this line, counted from 1. */
  line?: number
}

type SidePanelState = {
  /** By `panelKey(terminal, project)`. */
  projects: Record<string, ProjectPanel>
  /** Side panel width in pixels on wide screens; null is the default. */
  width: number | null
  /** File tree width in pixels; null is the default. */
  treeWidth: number | null

  openTool: (key: string, tool: PanelTool) => void
  /**
   * Makes a terminal tab for `shellId` active: switches to it when one already shows that shell,
   * otherwise opens one after the active tab.
   */
  openShell: (key: string, shellId: string) => void
  /**
   * Shows changes: in the active tab when it is a Changes tab, else the first Changes tab, else a new
   * one after the active tab. "Review" on a chat's files-changed card comes through here.
   */
  openChanges: (key: string, view: ChangesView) => void
  /** Changes what the given Changes tab shows (its mode menu). */
  setChangesView: (key: string, tabId: string, view: ChangesView) => void
  /** Forgets a terminal tab whose shell is gone (closed here or elsewhere); returns how many are left. */
  dropShell: (key: string, shellId: string) => number
  /** A new Files home tab after the active one. */
  newTab: (key: string) => void
  /** Closes a tab. Returns how many are left. */
  closeTab: (key: string, tabId: string) => number
  activate: (key: string, tabId: string) => void
  /**
   * Opens a file the way a browser opens a link: in the active tab when that is the Files home,
   * otherwise in the tab that already shows it, or a new tab after the active one.
   */
  openFile: (key: string, path: string, options?: OpenOptions) => void
  /** Shows the Files home in the active tab (pushed onto its history when a file is showing). */
  goHome: (key: string) => void
  back: (key: string) => void
  forward: (key: string) => void
  setTreeVisible: (key: string, visible: boolean) => void
  toggleFolder: (key: string, path: string) => void
  /** Opens every folder that holds `path`, and `path` itself when it is a folder. */
  reveal: (key: string, path: string, isFolder?: boolean) => void
  setWidth: (width: number | null) => void
  setTreeWidth: (width: number | null) => void
}

/**
 * Tabs are kept per project folder: `terminal:project` for the project folder (the key they always
 * had), `terminal:project:chat` for a chat in its own worktree (docs/plan/lody-m2.md §4.3).
 */
export function panelKey(terminalId: string | null, projectId: string, chatId?: string | null) {
  return `${terminalId ?? 'local'}:${projectId}${chatId ? `:${chatId}` : ''}`
}

/**
 * The folder the side panel shows for a project while `session` is open: that chat's worktree when it
 * has one, else the project folder, shared by every chat working there.
 */
export function panelScopeOf(
  project: { id: string },
  session: { id: string; projectId: string; worktree?: unknown } | null | undefined,
): PanelScope {
  const own = session && session.projectId === project.id && session.worktree
  return { projectId: project.id, chatId: own ? session.id : null }
}

/**
 * A stored panel with the tabs whose tool is no longer offered taken out, so a tool that was removed
 * from the menu does not come back as a tab that can only say it is coming soon. When the active tab
 * is one of them, the tab that took its place is active, as when a tab is closed.
 */
function offeredOnly(panel: ProjectPanel): ProjectPanel {
  const tabs = panel.tabs.filter((tab) => isOffered(tab.tool))
  if (tabs.length === panel.tabs.length) return panel
  if (tabs.some((tab) => tab.id === panel.activeTabId)) return { ...panel, tabs }
  const dropped = panel.tabs.findIndex((tab) => tab.id === panel.activeTabId)
  const kept = dropped < 0 ? tabs.length : panel.tabs.slice(0, dropped).filter((tab) => isOffered(tab.tool)).length
  return { ...panel, tabs, activeTabId: tabs[Math.min(kept, tabs.length - 1)]?.id ?? null }
}

function newTabOf(tool: PanelTool, page: PanelPage = HOME): PanelTab {
  return { id: localId('tab'), tool, history: [page], index: 0 }
}

function pushPage(tab: PanelTab, page: PanelPage): PanelTab {
  const history = [...tab.history.slice(0, tab.index + 1), page].slice(-MAX_HISTORY)
  return { ...tab, history, index: history.length - 1 }
}

function withRecent(recents: string[], path: string) {
  return [path, ...recents.filter((item) => item !== path)].slice(0, MAX_RECENTS)
}

function withExpanded(expanded: string[], paths: string[]) {
  const next = new Set(expanded)
  for (const path of paths) if (path) next.add(path)
  return next.size === expanded.length ? expanded : [...next]
}

/** Inserts `tab` right after the active one (or at the end) and makes it active. */
function insertAfterActive(panel: ProjectPanel, tab: PanelTab): ProjectPanel {
  const at = panel.tabs.findIndex((item) => item.id === panel.activeTabId)
  const tabs = [...panel.tabs]
  tabs.splice(at < 0 ? tabs.length : at + 1, 0, tab)
  return { ...panel, tabs, activeTabId: tab.id }
}

export const useSidePanel = create<SidePanelState>()(
  persist(
    (set, get) => {
      const panelOf = (key: string) => get().projects[key] ?? EMPTY
      const update = (key: string, change: (panel: ProjectPanel) => ProjectPanel) => {
        set((state) => ({ projects: { ...state.projects, [key]: change(state.projects[key] ?? EMPTY) } }))
      }
      const updateActive = (key: string, change: (tab: PanelTab) => PanelTab) => {
        update(key, (panel) => ({
          ...panel,
          tabs: panel.tabs.map((tab) => (tab.id === panel.activeTabId ? change(tab) : tab)),
        }))
      }

      return {
        projects: {},
        width: null,
        treeWidth: null,

        openTool: (key, tool) =>
          update(key, (panel) => {
            const existing = tool === 'side-chat' && panel.tabs.find((tab) => tab.tool === tool)
            return existing ? { ...panel, activeTabId: existing.id } : insertAfterActive(panel, newTabOf(tool))
          }),

        openShell: (key, shellId) =>
          update(key, (panel) => {
            const showing = panel.tabs.find((tab) => tab.tool === 'terminal' && tab.shellId === shellId)
            if (showing) return { ...panel, activeTabId: showing.id }
            return insertAfterActive(panel, { ...newTabOf('terminal'), shellId })
          }),

        openChanges: (key, view) =>
          update(key, (panel) => {
            const active = panel.tabs.find((tab) => tab.id === panel.activeTabId)
            const target = active?.tool === 'changes' ? active : panel.tabs.find((tab) => tab.tool === 'changes')
            if (target) {
              return {
                ...panel,
                activeTabId: target.id,
                tabs: panel.tabs.map((tab) => (tab.id === target.id ? { ...tab, changes: view } : tab)),
              }
            }
            return insertAfterActive(panel, { ...newTabOf('changes'), changes: view })
          }),

        setChangesView: (key, tabId, view) =>
          update(key, (panel) => ({
            ...panel,
            tabs: panel.tabs.map((tab) => (tab.id === tabId ? { ...tab, changes: view } : tab)),
          })),

        dropShell: (key, shellId) => {
          update(key, (panel) => {
            const tabs = panel.tabs.filter((tab) => !(tab.tool === 'terminal' && tab.shellId === shellId))
            if (tabs.length === panel.tabs.length) return panel
            const activeGone = !tabs.some((tab) => tab.id === panel.activeTabId)
            return { ...panel, tabs, activeTabId: activeGone ? (tabs.at(-1)?.id ?? null) : panel.activeTabId }
          })
          return panelOf(key).tabs.length
        },

        newTab: (key) => update(key, (panel) => insertAfterActive(panel, newTabOf('files'))),

        closeTab: (key, tabId) => {
          update(key, (panel) => {
            const at = panel.tabs.findIndex((tab) => tab.id === tabId)
            if (at < 0) return panel
            const tabs = panel.tabs.filter((tab) => tab.id !== tabId)
            // Closing the active tab activates its right neighbour, or its left one at the end.
            const activeTabId =
              panel.activeTabId === tabId ? (tabs[Math.min(at, tabs.length - 1)]?.id ?? null) : panel.activeTabId
            return { ...panel, tabs, activeTabId }
          })
          return panelOf(key).tabs.length
        },

        activate: (key, tabId) => update(key, (panel) => ({ ...panel, activeTabId: tabId })),

        openFile: (key, path, options = {}) => {
          update(key, (panel) => {
            const opened = {
              ...panel,
              recents: withRecent(panel.recents, path),
              expanded: withExpanded(panel.expanded, ancestors(path)),
            }
            const page: PanelPage = {
              kind: 'file',
              path,
              ...(options.line ? { focus: { line: options.line, nonce: Date.now() } } : {}),
            }
            const active = panel.tabs.find((tab) => tab.id === panel.activeTabId)
            if (options.newTab) return insertAfterActive(opened, newTabOf('files', page))

            if (active?.tool === 'files' && currentPage(active).kind === 'home') {
              return { ...opened, tabs: panel.tabs.map((tab) => (tab.id === active.id ? pushPage(tab, page) : tab)) }
            }
            const showing = panel.tabs.find((tab) => {
              const current = currentPage(tab)
              return tab.tool === 'files' && current.kind === 'file' && current.path === path
            })
            if (showing) {
              // The tab keeps its history; only the line on the page it shows changes.
              const onLine = (tab: PanelTab) => ({
                ...tab,
                history: tab.history.map((item, index) => (index === tab.index ? page : item)),
              })
              const tabs = options.line
                ? panel.tabs.map((tab) => (tab.id === showing.id ? onLine(tab) : tab))
                : panel.tabs
              return { ...opened, tabs, activeTabId: showing.id }
            }
            return insertAfterActive(opened, newTabOf('files', page))
          })
        },

        goHome: (key) => updateActive(key, (tab) => (currentPage(tab).kind === 'home' ? tab : pushPage(tab, HOME))),

        back: (key) => updateActive(key, (tab) => ({ ...tab, index: Math.max(0, tab.index - 1) })),

        forward: (key) =>
          updateActive(key, (tab) => ({ ...tab, index: Math.min(tab.history.length - 1, tab.index + 1) })),

        setTreeVisible: (key, visible) => update(key, (panel) => ({ ...panel, treeVisible: visible })),

        toggleFolder: (key, path) =>
          update(key, (panel) => ({
            ...panel,
            expanded: panel.expanded.includes(path)
              ? panel.expanded.filter((item) => item !== path)
              : [...panel.expanded, path],
          })),

        reveal: (key, path, isFolder = false) =>
          update(key, (panel) => ({
            ...panel,
            treeVisible: true,
            expanded: withExpanded(panel.expanded, isFolder ? [...ancestors(path), path] : ancestors(path)),
          })),

        setWidth: (width) => set({ width }),
        setTreeWidth: (treeWidth) => set({ treeWidth }),
      }
    },
    {
      name: 'agent-desk.side-panel.v1',
      // localStorage can throw (private mode, blocked site data); the tabs then last until reload.
      storage: createJSONStorage(() => ({
        getItem: readStored,
        setItem: writeStored,
        removeItem: (name: string) => {
          try {
            window.localStorage.removeItem(name)
          } catch {
            // nothing stored to remove
          }
        },
      })),
      version: 1,
      merge: (stored, current) => {
        const saved = stored as Partial<SidePanelState> | undefined
        if (!saved?.projects) return current
        const projects: Record<string, ProjectPanel> = {}
        for (const [key, panel] of Object.entries(saved.projects)) projects[key] = offeredOnly(panel)
        return { ...current, ...saved, projects }
      },
    },
  ),
)
