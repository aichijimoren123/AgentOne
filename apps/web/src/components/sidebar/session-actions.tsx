import type { KeyboardEvent, ReactNode } from 'react'
import { Bell, BellOff, Pencil, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { HighlightFollower } from '@/components/ui/highlight-follower'
import { Squircle } from '@/components/ui/squircle'
import { POPOVER_RADIUS } from '@/lib/squircle'
import type { Session } from '@/types'

/** The session actions popup: it moves (zoom, fade); `SessionActionSurface` inside it is the menu's surface. */
export const sessionActionPopupClass =
  'relative z-50 flex max-h-(--available-height) w-52 origin-(--transform-origin) flex-col text-popover-foreground outline-none duration-240 ease-(--ease-continuity) data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95'

/** The session actions menu's surface, with continuous corners like every menu (components/ui/squircle.tsx). */
export function SessionActionSurface({ children }: { children: ReactNode }) {
  return (
    <Squircle
      radius={POPOVER_RADIUS}
      edge={{ ink: 0.1, outside: true }}
      shadow="--shadow-popover"
      className="min-h-0 overflow-x-hidden overflow-y-auto bg-popover p-1.5"
    >
      <HighlightFollower selector="[data-highlighted]" />
      {children}
    </Squircle>
  )
}

/** Rename, mute, and delete. Desktop and the phone session list both render this. */
export function SessionActionItems({
  session,
  itemClassName,
  onRename,
  onToggleWake,
  onDelete,
}: {
  session: Session
  itemClassName?: string
  onRename: () => void
  onToggleWake: () => void
  onDelete: () => void
}) {
  return (
    <>
      <DropdownMenuItem className={itemClassName} onClick={onRename}>
        <Pencil />
        Rename
      </DropdownMenuItem>
      <DropdownMenuItem className={itemClassName} onClick={onToggleWake}>
        {session.wakeEnabled ? <BellOff /> : <Bell />}
        {session.wakeEnabled ? 'Mute background updates' : 'Allow background updates'}
      </DropdownMenuItem>
      <DropdownMenuItem className={itemClassName} variant="destructive" onClick={onDelete}>
        <Trash2 />
        Delete chat
      </DropdownMenuItem>
    </>
  )
}

export function SessionDeleteDialog({
  session,
  open,
  deleting,
  onOpenChange,
  onConfirm,
}: {
  session: Session
  open: boolean
  deleting: boolean
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete chat?</DialogTitle>
          <DialogDescription>
            “{session.title}” and its transcript will be removed from Agent Desk. Workspace files are untouched.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={deleting} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={deleting}
            onClick={onConfirm}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            {deleting ? 'Deleting…' : 'Delete'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Keyboard equivalent of the long-press, for a hardware keyboard on a phone-width window. */
export function openActionsFromKeyboard(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
  event.preventDefault()
  const rect = event.currentTarget.getBoundingClientRect()
  event.currentTarget.dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + rect.width / 2,
      clientY: rect.top + rect.height / 2,
    }),
  )
}
