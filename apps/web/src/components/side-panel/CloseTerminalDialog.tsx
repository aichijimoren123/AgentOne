import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

type CloseTerminalDialogProps = {
  /** The terminal being closed, or null when the dialog is not open. */
  shell: { title: string; cwd: string; exit: boolean } | null
  onConfirm: () => void
  onOpenChange: (open: boolean) => void
}

/**
 * Closing a terminal ends its shell and every process started in it, so it asks first. A shell that
 * already exited has nothing to end and is just forgotten; the prompt says so.
 */
export function CloseTerminalDialog({ shell, onConfirm, onOpenChange }: CloseTerminalDialogProps) {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog
      open={shell !== null}
      onOpenChange={(next) => {
        if (!busy) onOpenChange(next)
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{shell?.exit ? 'Clear this terminal?' : 'Close this terminal?'}</DialogTitle>
          <DialogDescription>
            {shell?.exit
              ? 'Its shell has already exited. This forgets it and closes the tab.'
              : 'Its shell and every process started in it are ended. There is no undo.'}
          </DialogDescription>
        </DialogHeader>
        {shell ? (
          <p className="rounded-lg bg-surface-subtle px-3 py-2 font-mono text-[12px] break-all text-muted-foreground">
            {shell.cwd}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={shell?.exit ? 'default' : 'destructive'}
            disabled={busy}
            onClick={() => {
              setBusy(true)
              onConfirm()
              setBusy(false)
            }}
          >
            {shell?.exit ? 'Clear' : 'End processes'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
