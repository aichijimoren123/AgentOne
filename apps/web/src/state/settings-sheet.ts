import { create } from 'zustand'

/**
 * The phone's Settings sheet (DESIGN.md → Phone → Settings): open over whatever page is showing, on its list
 * (`root`) or on one of its pages, a choice (`option:<id>`) or a section (`section:<id>`). A section's own pages
 * go after a slash: `section:models/provider/anthropic`.
 */
export type SettingsSheetPage = 'root' | `option:${string}` | `section:${string}`

/**
 * A page on the stack above the list, and the history entry it belongs to (`settingsSheet` in the entry's state).
 * A page pushed inside the sheet has an entry of its own; the page a deep link opens shares the sheet's entry, 1.
 */
export type SettingsSheetEntry = { page: SettingsSheetPage; depth: number; title?: string }

type SettingsSheetState = {
  open: boolean
  /** The page showing: the top of the stack, or the list. */
  page: SettingsSheetPage
  stack: SettingsSheetEntry[]
  show: (page?: SettingsSheetPage) => void
  /** Puts this page alone on the stack (the list when `root`). */
  setPage: (page: SettingsSheetPage) => void
  push: (entry: SettingsSheetEntry) => void
  /** Keeps the pages up to this history entry: what the system Back leaves. */
  unwindTo: (depth: number) => void
  /** Drops this many pages from the top. */
  pop: (count?: number) => void
  close: () => void
}

function withStack(stack: SettingsSheetEntry[]) {
  return { stack, page: stack.at(-1)?.page ?? 'root' }
}

function alone(page: SettingsSheetPage) {
  return withStack(page === 'root' ? [] : [{ page, depth: 1 }])
}

export const useSettingsSheet = create<SettingsSheetState>((set) => ({
  open: false,
  page: 'root',
  stack: [],
  show: (page = 'root') => set({ open: true, ...alone(page) }),
  setPage: (page) => set(alone(page)),
  push: (entry) => set((state) => withStack([...currentStack(state), entry])),
  unwindTo: (depth) => set((state) => withStack(currentStack(state).filter((entry) => entry.depth <= depth))),
  pop: (count = 1) =>
    set((state) => withStack(currentStack(state).slice(0, Math.max(0, currentStack(state).length - count)))),
  close: () => set({ open: false }),
}))

/**
 * The stack as it stands. A caller that set `page` alone (`setState({ page })`, as tests reset it) left `stack`
 * behind; the page wins then.
 */
export function currentStack(state: Pick<SettingsSheetState, 'page' | 'stack'>): SettingsSheetEntry[] {
  const top = state.stack.at(-1)?.page ?? 'root'
  if (top === state.page) return state.stack
  return alone(state.page).stack
}

/** A settings route's section (`#/settings/<id>`, or `<id>/<subpath>`) as a sheet page; none is the list. */
export function sheetPageFor(section: string | null): SettingsSheetPage {
  return section ? `section:${section}` : 'root'
}
