import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { usePhoneSheetNav } from './phone-sheet-nav'

/** Puts its children at the right of the sheet's title bar, where Done otherwise is. */
export function PhoneBarSlot({ children }: { children: ReactNode }) {
  const { barSlot } = usePhoneSheetNav()
  return barSlot ? createPortal(children, barSlot) : null
}
