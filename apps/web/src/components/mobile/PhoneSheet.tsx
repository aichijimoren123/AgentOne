import type { ReactNode } from 'react'
import { Drawer } from '@base-ui/react/drawer'
import { X } from 'lucide-react'
import { PhoneCircleButton } from './phone-controls'

type PhoneSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  children: ReactNode
}

/**
 * A tall bottom sheet for the phone session list: rounded top, circular close, centered title.
 * Dragging down dismisses it, the same gesture as the other phone drawers. Opaque fill, hairline
 * circle — not a glass surface.
 */
export function PhoneSheet({ open, onOpenChange, title, children }: PhoneSheetProps) {
  return (
    <Drawer.Root open={open} onOpenChange={onOpenChange}>
      <Drawer.VirtualKeyboardProvider>
        <Drawer.Portal>
          <Drawer.Backdrop className="fixed inset-0 min-h-dvh bg-black opacity-[calc(0.35*(1-var(--drawer-swipe-progress)))] transition-opacity duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:duration-0 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)] motion-reduce:duration-150 motion-reduce:data-ending-style:duration-150 supports-[-webkit-touch-callout:none]:absolute" />
          <Drawer.Viewport className="fixed inset-0 z-50 flex items-end justify-center">
            <Drawer.Popup
              data-phone-sheet={title}
              className="-mb-12 flex h-[calc(100dvh-0.5rem+3rem)] w-full flex-col rounded-t-[28px] bg-white pb-[calc(env(safe-area-inset-bottom,0px)+3rem)] text-[#1a1a1a] outline-none [transform:translateY(var(--drawer-swipe-movement-y))] transition-transform duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] data-swiping:select-none data-starting-style:[transform:translateY(calc(100%-3rem+2px))] data-ending-style:[transform:translateY(calc(100%-3rem+2px))] data-ending-style:duration-[calc(var(--drawer-swipe-strength)*400ms)] motion-reduce:[transform:none] motion-reduce:transition-opacity motion-reduce:duration-150 motion-reduce:data-starting-style:[transform:none] motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:[transform:none] motion-reduce:data-ending-style:opacity-0 motion-reduce:data-ending-style:duration-150"
            >
              <div className="relative flex h-14 shrink-0 items-center px-2">
                <PhoneCircleButton label="Close" onClick={() => onOpenChange(false)}>
                  <X className="size-5" aria-hidden="true" />
                </PhoneCircleButton>
                <Drawer.Title className="pointer-events-none absolute inset-x-14 truncate text-center text-[17px] font-semibold">
                  {title}
                </Drawer.Title>
              </div>
              <Drawer.Content className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.VirtualKeyboardProvider>
    </Drawer.Root>
  )
}
