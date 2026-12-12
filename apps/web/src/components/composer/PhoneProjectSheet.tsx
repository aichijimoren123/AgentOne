import { useMemo, useState } from 'react'
import { Check, Folder, FolderPlus, Search } from 'lucide-react'
import { BottomSheet } from '@/components/common/BottomSheet'
import { cn } from '@/lib/utils'
import { useProjects } from '@/state/projects-store'
import type { Project } from '@/types'

/**
 * Where a new chat starts, on a phone (DESIGN.md → Phone → Composer): a picker sheet like Work in and
 * Permissions beside it, with Body rows, a folder icon, and a check on the project in use. A search field sits
 * on top once the list is long. Add Workspace closes the picker and opens the Add Workspace sheet, which browses
 * the machine's folders; what it adds becomes the project the chat starts in.
 */
export function PhoneProjectSheet({
  open,
  onOpenChange,
  onAddWorkspace,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onAddWorkspace: () => void
}) {
  const { projects, newChatProject, setNewChatProject } = useProjects()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const visible = useMemo(
    () =>
      needle
        ? projects.filter(
            (project) =>
              project.name.toLowerCase().includes(needle) || project.workspacePath.toLowerCase().includes(needle),
          )
        : projects,
    [projects, needle],
  )

  function setOpen(next: boolean) {
    if (!next) setQuery('')
    onOpenChange(next)
  }

  function choose(project: Project) {
    setNewChatProject(project.id)
    setOpen(false)
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={setOpen}
      title="Start in"
      // With search, the sheet keeps its height while results narrow, rather than shrinking under the finger.
      className={projects.length > SEARCH_AFTER ? 'h-[calc(85dvh+3rem)]' : undefined}
      header={
        projects.length > SEARCH_AFTER ? (
          <label className="flex h-11 items-center gap-2 rounded-xl bg-control-fill px-3">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              value={query}
              placeholder="Search"
              aria-label="Search projects"
              enterKeyHint="search"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                const first = visible[0]
                if (first) choose(first)
              }}
            />
          </label>
        ) : undefined
      }
    >
      <ul aria-label="Projects" className="space-y-1 py-1">
        {visible.map((project) => {
          const selected = project.id === newChatProject?.id
          return (
            <li key={project.id}>
              <button type="button" aria-pressed={selected} onClick={() => choose(project)} className={row}>
                <Folder className="size-5 shrink-0 text-foreground/60" aria-hidden="true" strokeWidth={1.75} />
                <span className="min-w-0 flex-1 truncate text-body">{project.name}</span>
                {selected ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}
              </button>
            </li>
          )
        })}
      </ul>
      {visible.length === 0 ? (
        <p className="px-3 py-6 text-center text-subhead text-muted-foreground">
          {projects.length === 0 ? 'No projects yet.' : `No projects match “${query.trim()}”.`}
        </p>
      ) : null}
      {needle ? null : (
        <ul aria-label="Add" className="mt-1 border-t border-border-subtle pt-2 pb-1">
          <li>
            <button
              type="button"
              onClick={() => {
                setOpen(false)
                onAddWorkspace()
              }}
              className={row}
            >
              <FolderPlus className="size-5 shrink-0 text-foreground/60" aria-hidden="true" strokeWidth={1.75} />
              <span className="min-w-0 flex-1 truncate text-body">Add Workspace</span>
            </button>
          </li>
        </ul>
      )}
    </BottomSheet>
  )
}

/** Search shows past this many projects: below it the whole list fits without one. */
const SEARCH_AFTER = 6

/** The sheet's row: the same shape as Work in and Permissions (rounded, the ink wash on press). */
const row = cn(
  'flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors select-none',
  'active:bg-foreground/12 active:duration-0',
)
