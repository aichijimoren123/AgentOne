import { createContext, useContext } from 'react'

/**
 * What a phone settings page can do with the sheet it is in: open a page of its own under its section
 * (`provider/anthropic` under Models), go back, and put a button in the title bar (Save) in place of Done.
 */
export type PhoneSheetNav = {
  /** Opens a page under this section, with a title for the bar. */
  push: (subpath: string, title: string) => void
  /** Goes back this many pages (one by default). */
  back: (count?: number) => void
  /** Where `PhoneBarSlot` puts its button. */
  barSlot: HTMLElement | null
}

export const PhoneSheetNavContext = createContext<PhoneSheetNav | null>(null)

export function usePhoneSheetNav(): PhoneSheetNav {
  const nav = useContext(PhoneSheetNavContext)
  if (!nav) throw new Error('usePhoneSheetNav must be used inside the phone Settings sheet')
  return nav
}
