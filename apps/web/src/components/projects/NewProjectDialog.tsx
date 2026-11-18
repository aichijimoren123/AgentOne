import { useState, type FormEvent } from 'react'
import { errorMessage } from '@/api/client'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useChat } from '@/state/chat-context'

type NewProjectDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called after the project is added; it is already the one new chats start in. */
  onCreated?: () => void
}

/**
 * Adds a folder as a project: on the server machine, or on an SSH host the server can reach with a
 * key. From another device the server asks for a terminal code.
 */
export function NewProjectDialog({ open, onOpenChange, onCreated }: NewProjectDialogProps) {
  const { addProject } = useChat()
  const [path, setPath] = useState('')
  const [host, setHost] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const suggestedName = lastSegment(path)
  const finalName = name.trim() || suggestedName

  function reset() {
    setPath('')
    setHost('')
    setName('')
    setError(null)
    setBusy(false)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!path.trim() || !finalName || busy) return
    setBusy(true)
    setError(null)
    try {
      await addProject(finalName, path.trim(), host.trim() || undefined)
      reset()
      onOpenChange(false)
      onCreated?.()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not add that project.'))
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset()
        onOpenChange(next)
      }}
    >
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>
              A folder the agent can read, edit, and run commands in, on the server machine or on an SSH host.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-1.5">
            <Label htmlFor="project-path">Folder</Label>
            <Input
              id="project-path"
              value={path}
              autoFocus
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              placeholder="~/code/my-app"
              className="h-9 font-mono text-[13px]"
              onChange={(event) => setPath(event.target.value)}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="project-host">
              SSH host <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Input
              id="project-host"
              value={host}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              placeholder="devbox or me@build.example.com"
              aria-describedby="project-host-hint"
              className="h-9 font-mono text-[13px]"
              onChange={(event) => setHost(event.target.value)}
            />
            <p id="project-host-hint" className="text-[12px] leading-snug text-muted-foreground">
              Leave empty for the server machine. A host needs key login and a known host key: run{' '}
              <code className="font-mono">ssh {host.trim() || 'host'}</code> once in the server terminal first.
              &ldquo;Approve for me&rdquo; asks for every change there.
            </p>
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="project-name">Name</Label>
            <Input
              id="project-name"
              value={name}
              placeholder={suggestedName || 'my-app'}
              className="h-9"
              onChange={(event) => setName(event.target.value)}
            />
          </div>

          {error ? (
            <p role="alert" className="text-[13px] text-destructive">
              {error}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !path.trim() || !finalName}>
              {busy ? (host.trim() ? 'Connecting…' : 'Adding…') : 'Add project'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function lastSegment(path: string) {
  return (
    path
      .trim()
      .replace(/[/\\]+$/, '')
      .split(/[/\\]/)
      .at(-1)
      ?.replace(/^~$/, '') ?? ''
  )
}
