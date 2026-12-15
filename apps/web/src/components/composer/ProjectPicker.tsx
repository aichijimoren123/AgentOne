import { useCallback, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Popover as PopoverPrimitive } from '@base-ui/react/popover'
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  Folder,
  FolderPlus,
  GitBranch,
  Laptop,
  LoaderCircle,
  Search,
} from 'lucide-react'
import * as api from '@/api/endpoints'
import { NewProjectDialog } from '@/components/projects/NewProjectDialog'
import { NewWorkspaceSheet } from '@/components/projects/NewWorkspaceSheet'
import { folderName, joinPath, tildePath } from '@/lib/folder-path'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { useProjects } from '@/state/projects-store'
import { PhoneProjectSheet } from './PhoneProjectSheet'
import { WorktreeChoice } from './WorktreeChoice'
import type { Project } from '@/types'

const chip =
  'relative inline-flex h-7 max-w-40 min-w-0 shrink-0 items-center gap-1 rounded-(--radius-control) pr-1.5 pl-2.5 text-[13px] text-foreground/80 transition-colors hoverable:hover:bg-surface-hover hoverable:hover:text-foreground active:bg-foreground/12 active:text-foreground active:duration-0 aria-expanded:bg-surface-active aria-expanded:text-foreground touch:after:absolute touch:after:inset-x-0 touch:after:-inset-y-2'

const row =
  'flex min-h-8 w-full items-center gap-2 rounded-(--radius-popover-item) px-2 py-1 text-left text-sm transition-colors outline-none'

/**
 * A new chat's side of the context line (on the desktop composer's tab): which project it starts in (switchable)
 * and that folder's current git branch. The switcher is a popover on wide screens and, on phones, a picker
 * sheet (`PhoneProjectSheet`) whose Add Workspace opens the folder-browsing Add Workspace sheet. `ComposerContext` lays it out; a thread shows `ProjectLabel` in the same place.
 *
 * The popover is one panel with two views: the projects to start in, and a folder
 * browser for opening a folder that is not a project yet. Opening a folder adds it as a project
 * named after the folder, so the common case never asks for a name.
 */
export function ProjectContext() {
  const { newChatProject, setNewChatProject, newChatWorktree, newChatWorktreeBase, setNewChatWorktree } = useChat()
  const projectId = newChatProject?.id
  const loadBranches = useCallback(() => (projectId ? api.listBranches(projectId) : Promise.resolve([])), [projectId])
  const isPhone = useMediaQuery('(max-width: 767px)')
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)

  const label = (
    <>
      <span className="truncate">{newChatProject?.name ?? 'Choose a project'}</span>
      <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
    </>
  )

  return (
    <>
      {isPhone ? (
        <>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={open}
            className={chip}
            onClick={() => setOpen(true)}
          >
            {label}
          </button>
          <PhoneProjectSheet open={open} onOpenChange={setOpen} onAddWorkspace={() => setAdding(true)} />
        </>
      ) : (
        <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
          <PopoverPrimitive.Trigger render={<button type="button" className={chip} />}>
            {label}
          </PopoverPrimitive.Trigger>
          <PopoverPrimitive.Portal>
            <PopoverPrimitive.Positioner
              side="bottom"
              align="start"
              sideOffset={6}
              className="isolate z-50 outline-none"
            >
              <PopoverPrimitive.Popup
                aria-label="Start in"
                className="relative flex w-[340px] max-w-[calc(100vw-2rem)] origin-(--transform-origin) flex-col rounded-(--radius-popover) bg-popover text-popover-foreground shadow-(--shadow-picker) ring-1 ring-border duration-240 ease-(--ease-continuity) outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
              >
                <ProjectPanel
                  onDone={() => setOpen(false)}
                  onNewProject={() => {
                    setOpen(false)
                    setAdding(true)
                  }}
                />
              </PopoverPrimitive.Popup>
            </PopoverPrimitive.Positioner>
          </PopoverPrimitive.Portal>
        </PopoverPrimitive.Root>
      )}

      {/* A git project: work on its branch, or in a new worktree from it or another branch (docs/plan/lody-m2.md §4.1). */}
      {newChatProject?.branch ? (
        <WorktreeChoice
          branch={newChatProject.branch}
          worktree={newChatWorktree}
          base={newChatWorktreeBase}
          onChange={setNewChatWorktree}
          loadBranches={loadBranches}
        />
      ) : null}

      {isPhone ? (
        // The phone's Add Workspace browses the machine's folders; what it adds is where the chat starts.
        <NewWorkspaceSheet open={adding} onOpenChange={setAdding} onAdded={setNewChatProject} />
      ) : (
        <NewProjectDialog open={adding} onOpenChange={setAdding} />
      )}
    </>
  )
}

type ProjectPanelProps = {
  /** Closes the popover. */
  onDone: () => void
  /** Opens the full dialog: type a path and pick a name. */
  onNewProject: () => void
}

/** The popover's body: projects, or the folder browser. (Phones use `PhoneProjectSheet`.) */
function ProjectPanel({ onDone, onNewProject }: ProjectPanelProps) {
  const {
    projects,
    newChatProject,
    setNewChatProject,
    folder,
    openFolder,
    startBrowsing: browse,
    addProject,
  } = useProjects()
  const [query, setQuery] = useState('')
  const [browsing, setBrowsing] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const visible = useMemo(() => filterProjects(projects, query), [projects, query])

  function startBrowsing() {
    setError(null)
    setBrowsing(true)
    void browse()
  }

  function choose(project: Project) {
    setNewChatProject(project.id)
    onDone()
  }

  async function open(path: string) {
    // A folder that is already a project is just selected; no second project for the same place.
    const existing = projects.find((project) => project.workspacePath === path)
    if (existing) return choose(existing)
    setError(null)
    setBusy(path)
    try {
      await addProject(folderName(path), path)
      onDone()
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : 'Could not open that folder.')
    } finally {
      setBusy(null)
    }
  }

  if (browsing) {
    return (
      <div className="flex flex-col">
        <div className="flex items-center gap-1 border-b border-border-subtle px-2 py-2">
          <button
            type="button"
            aria-label="Back to projects"
            className="flex size-6 shrink-0 items-center justify-center rounded-(--radius-popover-item) text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            onClick={() => {
              setBrowsing(false)
              setError(null)
            }}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </button>
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
            <Laptop className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate font-medium">This machine</span>
          </span>
          <button
            type="button"
            className="shrink-0 rounded-(--radius-popover-item) px-2 py-1 text-[12px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            onClick={onNewProject}
          >
            Type a path…
          </button>
        </div>

        <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-2">
          <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="truncate font-mono text-[12px] text-foreground/80" title={folder?.path}>
            {folder?.path ? tildePath(folder.path, folder.home) : '…'}
          </span>
        </div>

        <div className="max-h-[300px] overflow-y-auto px-1.5 py-1">
          {folder?.parent ? (
            <button
              type="button"
              className={cn(row, 'text-muted-foreground')}
              onClick={() => void openFolder(folder.parent!)}
            >
              <ArrowUp className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Parent folder</span>
            </button>
          ) : null}

          {folder?.loading ? (
            <p className="flex items-center gap-2 px-2 py-3 text-[12.5px] text-muted-foreground">
              <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
              Reading folders…
            </p>
          ) : null}

          {folder?.error ? (
            <p role="alert" className="px-2 py-3 text-[12.5px] text-destructive">
              {folder.error}
            </p>
          ) : null}

          {!folder?.loading && !folder?.error
            ? folder?.folders.map((name) => (
                <button
                  key={name}
                  type="button"
                  className={cn(row, 'text-foreground/90 hover:bg-accent')}
                  disabled={busy !== null}
                  onClick={() => void openFolder(joinPath(folder.path, name))}
                >
                  <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate">{name}</span>
                </button>
              ))
            : null}

          {!folder?.loading && !folder?.error && folder?.folders.length === 0 ? (
            <p className="px-2 py-3 text-[12.5px] text-muted-foreground">No folders inside.</p>
          ) : null}

          {folder?.truncated ? (
            <p className="px-2 py-2 text-[12px] text-muted-foreground">Only the first 500 folders are shown.</p>
          ) : null}
        </div>

        {error ? (
          <p role="alert" className="border-t border-border-subtle px-3 py-2 text-[12.5px] text-destructive">
            {error}
          </p>
        ) : null}

        <div className="border-t border-border-subtle p-1.5">
          <button
            type="button"
            className={cn(row, 'bg-secondary/60 font-medium text-foreground hover:bg-secondary')}
            disabled={!folder?.path || folder.loading || busy !== null}
            onClick={() => folder?.path && void open(folder.path)}
          >
            {busy !== null ? (
              <LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
            ) : (
              <FolderPlus className="size-3.5 shrink-0" aria-hidden="true" />
            )}
            <span className="truncate">
              {busy !== null ? 'Opening…' : `Open ${folder?.path ? folderName(folder.path) : 'this folder'}`}
            </span>
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-2 border-b border-border-subtle px-3 py-2">
        <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          value={query}
          placeholder="Search projects"
          aria-label="Search projects"
          className="w-full min-w-0 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
            if (event.key !== 'Enter') return
            const first = visible[0]
            if (first) choose(first)
          }}
        />
      </div>

      <div className="max-h-[320px] overflow-y-auto px-1.5 py-1">
        <Section label="Projects">
          {visible.map((project) => {
            const selected = project.id === newChatProject?.id
            return (
              <Tooltip key={project.id}>
                <TooltipTrigger
                  render={
                    <button
                      type="button"
                      aria-pressed={selected}
                      className={cn(row, 'hover:bg-accent', selected ? 'bg-accent/60' : undefined)}
                      onClick={() => choose(project)}
                    />
                  }
                >
                  <Folder className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className={cn('min-w-0 flex-1 truncate', selected ? 'font-medium' : undefined)}>
                    {project.name}
                  </span>
                  {selected ? <Check className="size-3.5 shrink-0 text-foreground" aria-hidden="true" /> : null}
                </TooltipTrigger>
                <TooltipContent side="left" sideOffset={8} className="max-w-sm font-mono text-[11px] break-all">
                  {project.workspacePath}
                </TooltipContent>
              </Tooltip>
            )
          })}
          {visible.length === 0 ? (
            <p className="px-2 py-2 text-[12.5px] text-muted-foreground">
              {projects.length === 0 ? 'No projects yet.' : `No projects match “${query.trim()}”.`}
            </p>
          ) : null}
        </Section>

        <Section label="Open a folder">
          <button type="button" className={cn(row, 'hover:bg-accent')} onClick={startBrowsing}>
            <Laptop className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="flex-1 truncate">This machine</span>
          </button>
          <button type="button" className={cn(row, 'hover:bg-accent')} onClick={onNewProject}>
            <FolderPlus className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="flex-1 truncate">Type a path…</span>
          </button>
        </Section>
      </div>

      <p className="border-t border-border-subtle px-3 py-2 text-[11.5px] text-muted-foreground">
        Opening a folder adds it as a project, named after the folder.
      </p>
    </div>
  )
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="py-1.5 first:pt-0.5 last:pb-0.5">
      <div className="px-2 py-1 text-[11.5px] font-medium text-muted-foreground select-none">{label}</div>
      <div className="flex flex-col gap-px">{children}</div>
    </div>
  )
}

/** Read-only: the agent can switch branches itself; the desk only reports where the folder is. */
export function BranchLabel({ branch }: { branch: string }) {
  return (
    <span
      title={`Checked-out branch: ${branch}`}
      className="inline-flex h-7 min-w-0 items-center gap-1 pr-2 pl-1.5 font-mono text-[13px] text-muted-foreground"
    >
      <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{branch}</span>
    </span>
  )
}

function filterProjects(projects: Project[], query: string) {
  const needle = query.trim().toLowerCase()
  if (!needle) return projects
  return projects.filter(
    (project) => project.name.toLowerCase().includes(needle) || project.workspacePath.toLowerCase().includes(needle),
  )
}
