import { create } from 'zustand'

/**
 * The phone's Settings sheet (DESIGN.md → Phone → Settings): open over whatever page is showing, on its list
 * (`root`) or on one of its pages, a choice (`option:<id>`) or a section (`section:<id>`).
 */
export type SettingsSheetPage = 'root' | `option:${string}` | `section:${string}`

type SettingsSheetState = {
  open: boolean
  page: SettingsSheetPage
  show: (page?: SettingsSheetPage) => void
  setPage: (page: SettingsSheetPage) => void
  close: () => void
}

export const useSettingsSheet = create<SettingsSheetState>((set) => ({
  open: false,
  page: 'root',
  show: (page = 'root') => set({ open: true, page }),
  setPage: (page) => set({ page }),
  close: () => set({ open: false }),
}))

/** A settings route's section (`#/settings/<id>`) as a sheet page; none is the list. */
export function sheetPageFor(section: string | null): SettingsSheetPage {
  return section ? `section:${section}` : 'root'
}
