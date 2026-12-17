import { useEffect, useState, type FormEvent } from 'react'
import { ChevronLeft, Folder, LoaderCircle } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { PhoneCircleButton } from '@/components/mobile/phone-controls'
import {
  PhoneBarAction,
  PhoneFieldRow,
  PhoneFormNote,
  PhoneGroup,
  PhoneInfoRow,
  PhoneNavRow,
  PhonePage,
} from '@/components/mobile/phone-form'
import { PhoneSheet } from '@/components/mobile/PhoneSheet'
import { useSheetHistory } from '@/hooks/use-sheet-history'
import { folderName, joinPath, tildePath } from '@/lib/folder-path'
import { useChat } from '@/state/chat-context'
import { useProjects } from '@/state/projects-store'

/** The history entries the sheet pushes (DESIGN.md → Phone → Add Workspace): 1 for the sheet, 2 for Type a Path. */
const SHEET_STATE = 'workspaceSheet'

type NewWorkspaceSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Opens the workspace once it is added, or when the folder already was one. */
  onAdded: (projectId: string) => void
}

/**
 * Adding a workspace on a phone (DESIGN.md → Phone → Forms): choose before typing (HIG `entering-data.md`).
 * The sheet opens on the server machine's folders, where the last browse left off: a tap goes into a folder,
 * Add in the title bar adds the one showing, named after it, and opens it. A folder that already is a workspace
 * reads Open instead.
 * Typing a path is the fallback, a page of its own with the path and an optional name.
 */
export function NewWorkspaceSheet({ open, onOpenChange, onAdded }: NewWorkspaceSheetProps) {
  const [page, setPage] = useState<'browse' | 'type'>('browse')
  const [typed, setTyped] = useState({ path: '', name: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { addProject } = useChat()
  const { projects, folder, openFolder, startBrowsing } = useProjects()

  // Each opening lists the folder the last browse left off at.
  useEffect(() => {
    if (open) void startBrowsing()
  }, [open, startBrowsing])

  /** Closing starts the next opening fresh: the folders, nothing typed. */
  function setOpen(next: boolean) {
    if (!next) {
      setPage('browse')
      setTyped({ path: '', name: '' })
      setError(null)
      setBusy(false)
    }
    onOpenChange(next)
  }

  // History, like the Settings sheet: an entry for the sheet and one for Type a Path, so the system Back goes
  // from Type a Path to the folders, then closes the sheet and leaves the workspaces page as it was.
  const sheetHistory = useSheetHistory(SHEET_STATE, open, (depth) => {
    if (depth === 0) setOpen(false)
    else if (depth === 1) setPage('browse')
  })

  function openTypePath() {
    sheetHistory.pushPage()
    setPage('type')
  }

  /** Closes the sheet, its history entries first, then opens the workspace on a clean history. */
  function finish(projectId: string) {
    sheetHistory.leave(() => onAdded(projectId))
  }

  async function add(path: string, name: string) {
    const existing = projects.find((project) => project.workspacePath === path)
    if (existing) {
      finish(existing.id)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const project = await addProject(name, path)
      finish(project.id)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not add that folder.'))
      setBusy(false)
    }
  }

  const here = folder && !folder.loading && !folder.error ? folder.path : null
  const already = here ? projects.some((project) => project.workspacePath === here) : false

  return (
    <PhoneSheet
      open={open}
      onOpenChange={setOpen}
      title={page === 'type' ? 'Type a Path' : 'Add Workspace'}
      surface="grouped"
      pageKey={page}
      pageDirection={page === 'type' ? 'forward' : 'back'}
      leading={
        page === 'type' ? (
          <PhoneCircleButton label="Back" onClick={() => sheetHistory.back()}>
            <ChevronLeft className="size-5" aria-hidden="true" />
          </PhoneCircleButton>
        ) : undefined
      }
      action={
        page === 'type' ? (
          <PhoneBarAction form="new-workspace-path" disabled={busy || !typed.path.trim()}>
            {busy ? 'Adding…' : 'Add'}
          </PhoneBarAction>
        ) : (
          <PhoneBarAction disabled={!here || busy} onClick={() => here && void add(here, folderName(here))}>
            {busy ? 'Adding…' : already ? 'Open' : 'Add'}
          </PhoneBarAction>
        )
      }
    >
      {page === 'type' ? (
        <TypePath
          value={typed}
          onChange={setTyped}
          error={error}
          onSubmit={() => {
            const path = typed.path.trim()
            if (path && !busy) void add(path, typed.name.trim() || folderName(path))
          }}
        />
      ) : (
        <PhonePage>
          <PhoneGroup
            title={
              <span className="flex items-center gap-1.5">
                {folder?.loading ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : null}
                <span className="truncate font-mono">
                  {folder?.path ? tildePath(folder.path, folder.home) : 'This machine'}
                </span>
              </span>
            }
            footer={
              folder?.truncated
                ? 'Only the first 500 folders are shown.'
                : `${already ? 'Open' : 'Add'} uses the folder above, named after it.`
            }
          >
            {folder?.parent ? (
              <PhoneNavRow
                title="Parent Folder"
                leading={<ChevronLeft className="size-[22px] text-faint" aria-hidden="true" strokeWidth={1.75} />}
                onClick={() => void openFolder(folder.parent!)}
                disabled={busy}
              />
            ) : null}
            {folder?.error ? <PhoneInfoRow title={<span className="text-destructive">{folder.error}</span>} /> : null}
            {folder && !folder.error && !folder.loading && folder.folders.length === 0 ? (
              <PhoneInfoRow title={<span className="text-muted-foreground">No folders inside</span>} />
            ) : null}
            {folder && !folder.error
              ? folder.folders.map((name) => (
                  <PhoneNavRow
                    key={name}
                    title={name}
                    leading={<Folder className="size-[22px] text-faint" aria-hidden="true" strokeWidth={1.75} />}
                    onClick={() => void openFolder(joinPath(folder.path, name))}
                    disabled={busy}
                  />
                ))
              : null}
          </PhoneGroup>
          {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}

          <PhoneGroup label="Other ways">
            <PhoneNavRow title="Type a Path" onClick={openTypePath} />
          </PhoneGroup>
        </PhonePage>
      )}
    </PhoneSheet>
  )
}

/** The fallback: a path on the server machine, and a name that defaults to the folder's. Add waits for a path. */
function TypePath({
  value,
  onChange,
  error,
  onSubmit,
}: {
  value: { path: string; name: string }
  onChange: (value: { path: string; name: string }) => void
  error: string | null
  onSubmit: () => void
}) {
  const suggested = value.path.trim() ? folderName(value.path.trim()) : ''

  function submit(event: FormEvent) {
    event.preventDefault()
    // The sheet can be opened from inside the composer's form (Start in → Add Workspace); React bubbles a
    // portal's events through the component tree, so without this the composer would send its draft too.
    event.stopPropagation()
    onSubmit()
  }

  return (
    <PhonePage>
      <form id="new-workspace-path" onSubmit={submit}>
        <PhoneGroup
          label="Folder"
          footer="A folder on the server machine the agent can read, edit, and run commands in."
        >
          <PhoneFieldRow
            label="Path"
            value={value.path}
            autoFocus
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="next"
            placeholder="~/code/my-app"
            className="font-mono placeholder:font-mono"
            onChange={(event) => onChange({ ...value, path: event.target.value })}
          />
          <PhoneFieldRow
            label="Name"
            value={value.name}
            autoComplete="off"
            autoCorrect="off"
            enterKeyHint="go"
            placeholder={suggested || 'Optional'}
            onChange={(event) => onChange({ ...value, name: event.target.value })}
          />
        </PhoneGroup>
      </form>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
    </PhonePage>
  )
}
