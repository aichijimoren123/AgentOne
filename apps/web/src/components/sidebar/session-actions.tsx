import type { KeyboardEvent } from 'react'
import { useChat } from '@/state/chat-context'
import { Bell, EyeOff, Pencil, Trash2 } from 'lucide-react'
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
import { useCan } from '@/state/runtimes'
import type { Session } from '@/types'

export const sessionActionPopupClass =
  'popup-motion z-50 max-h-(--available-height) w-52 overflow-x-hidden overflow-y-auto rounded-(--radius-popover) bg-popover p-1.5 text-popover-foreground shadow-(--shadow-popover) ring-1 ring-hairline-popover outline-none data-closed:overflow-hidden'

/**
 * Rename and delete. Desktop and the phone session list both render this. Chats are no longer muted from here; one
 * muted earlier keeps the way to undo it, which is nowhere else.
 */
export function SessionActionItems({
  session,
  itemClassName,
  onRename,
  onAllowWake,
  onDelete,
}: {
  session: Session
  itemClassName?: string
  onRename: () => void
  onAllowWake: () => void
  onDelete: () => void
}) {
  const canWake = useCan(session, 'wake')
  const { native } = useChat()
  if (session.external)
    return (
      <DropdownMenuItem className={itemClassName} onClick={() => native?.hide(session.id)}>
        <EyeOff />
        Hide from AgentOne
      </DropdownMenuItem>
    )
  return (
    <>
      <DropdownMenuItem className={itemClassName} onClick={onRename}>
        <Pencil />
        Rename
      </DropdownMenuItem>
      {session.wakeEnabled || !canWake ? null : (
        <DropdownMenuItem className={itemClassName} onClick={onAllowWake}>
          <Bell />
          Allow background updates
        </DropdownMenuItem>
      )}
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
