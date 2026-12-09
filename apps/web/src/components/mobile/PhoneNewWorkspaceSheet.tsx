import { useState, type FormEvent } from 'react'
import { errorMessage } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useChat } from '@/state/chat-context'
import { PhoneSheet } from './PhoneSheet'

type PhoneNewWorkspaceSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called after the workspace is added; it is already the one new chats start in. */
  onCreated?: () => void
}

/**
 * Phone add-workspace form. Same fields as the desktop dialog, in the phone bottom sheet.
 * Desktop keeps `NewProjectDialog`.
 */
export function PhoneNewWorkspaceSheet({ open, onOpenChange, onCreated }: PhoneNewWorkspaceSheetProps) {
  const { addProject } = useChat()
  const [path, setPath] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const suggestedName = lastSegment(path)
  const finalName = name.trim() || suggestedName

  function reset() {
    setPath('')
    setName('')
    setError(null)
    setBusy(false)
  }

  function changeOpen(next: boolean) {
    if (!next) reset()
    onOpenChange(next)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!path.trim() || !finalName || busy) return
    setBusy(true)
    setError(null)
    try {
      await addProject(finalName, path.trim())
      reset()
      onOpenChange(false)
      onCreated?.()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not add that workspace.'))
      setBusy(false)
    }
  }

  return (
    <PhoneSheet open={open} onOpenChange={changeOpen} title="Add Workspace">
      <form onSubmit={submit} className="grid gap-4 px-4 pt-1 pb-4">
        <div className="grid gap-1.5">
          <Label htmlFor="phone-workspace-path">Folder</Label>
          <Input
            id="phone-workspace-path"
            value={path}
            autoFocus
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            placeholder="~/code/my-app"
            className="h-11 font-mono text-[16px]"
            onChange={(event) => setPath(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="phone-workspace-name">Name</Label>
          <Input
            id="phone-workspace-name"
            value={name}
            placeholder={suggestedName || 'my-app'}
            className="h-11 text-[16px]"
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <p className="text-[13px] leading-5 text-[#6f6f6f]">
          A folder on this host the agent can read, edit, and run commands in.
        </p>
        {error ? (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        ) : null}
        <Button type="submit" disabled={busy || !path.trim() || !finalName} className="h-11">
          {busy ? 'Adding…' : 'Add workspace'}
        </Button>
      </form>
    </PhoneSheet>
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
