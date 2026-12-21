import { createContext, useContext } from 'react'

/**
 * What a phone settings page can do with the sheet it is in (the Settings sheet, or the composer's + sheet for Apps): open a page of its own under its section
 * (`provider/anthropic` under Models), go back, and put a button in the title bar (Save) in place of Done.
 */
export type PhoneSheetNav = {
  /** Opens a page under this section, with a title for the bar. */
  push: (subpath: string, title: string) => void
  /** Goes back this many pages (one by default). */
  back: (count?: number) => void
  /** Where `PhoneBarSlot` puts its button. */
  barSlot: HTMLElement | null
  /**
   * Leaves a page that is done (a finished sign-in): back to the page under it, or to the section's first page
   * when a link opened this one directly and there is nothing under it.
   */
  up: () => void
  /** Closes the sheet, its history entries first, then runs `then` (opening another page of the app). */
  leave: (then: () => void) => void
}

export const PhoneSheetNavContext = createContext<PhoneSheetNav | null>(null)

export function usePhoneSheetNav(): PhoneSheetNav {
  const nav = useContext(PhoneSheetNavContext)
  if (!nav) throw new Error('usePhoneSheetNav must be used inside the phone Settings sheet')
  return nav
}
