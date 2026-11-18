import { useState } from 'react'
import { Check, ChevronDown, Folder, FolderPlus, GitBranch } from 'lucide-react'
import { BottomSheet } from '@/components/common/BottomSheet'
import { NewProjectDialog } from '@/components/projects/NewProjectDialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { projectLocation } from '@/lib/project-location'

const chip =
  'inline-flex h-7 min-w-0 items-center gap-1 rounded-md px-2 text-[13px] text-foreground/80 transition-colors hover:bg-surface-hover hover:text-foreground aria-expanded:bg-surface-active aria-expanded:text-foreground'

/**
 * The line above a new chat's composer: which project it starts in (switchable) and that
 * folder's current git branch. The switcher is a dropdown on wide screens and a bottom sheet on phones.
 */
export function ProjectContext() {
  const { projects, newChatProject, setNewChatProject } = useChat()
  const isPhone = useMediaQuery('(max-width: 767px)')
  const [adding, setAdding] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)

  const label = (
    <>
      <span className="truncate">{newChatProject?.name ?? 'Choose a project'}</span>
      <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
    </>
  )

  return (
    <div className="flex min-w-0 items-center gap-0.5 px-1 pb-2">
      {isPhone ? (
        <>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={sheetOpen}
            className={chip}
            onClick={() => setSheetOpen(true)}
          >
            {label}
          </button>
          <BottomSheet open={sheetOpen} onOpenChange={setSheetOpen} title="Start in">
            <ul>
              {projects.map((project) => {
                const selected = project.id === newChatProject?.id
                return (
                  <li key={project.id}>
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setNewChatProject(project.id)
                        setSheetOpen(false)
                      }}
                      className={cn(
                        'flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors active:bg-surface-active',
                        selected ? 'bg-surface-subtle font-medium' : undefined,
                      )}
                    >
                      <Folder className="size-4.5 shrink-0 text-foreground/55" aria-hidden="true" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="truncate text-[15px]">{project.name}</span>
                        <span className="truncate font-mono text-[12px] text-muted-foreground">
                          {projectLocation(project)}
                          {project.branch ? ` · ${project.branch}` : ''}
                        </span>
                      </span>
                      {selected ? <Check className="size-4 shrink-0 text-accent-blue" aria-hidden="true" /> : null}
                    </button>
                  </li>
                )
              })}
              <li className="mt-1 border-t border-border-subtle pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setSheetOpen(false)
                    setAdding(true)
                  }}
                  className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] text-foreground/80 transition-colors active:bg-surface-active"
                >
                  <FolderPlus className="size-4.5 shrink-0 text-foreground/55" aria-hidden="true" />
                  New project…
                </button>
              </li>
            </ul>
          </BottomSheet>
        </>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger render={<button type="button" className={chip} />}>{label}</DropdownMenuTrigger>
          <DropdownMenuContent align="start" sideOffset={6} className="w-72">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Start in</DropdownMenuLabel>
              {projects.map((project) => (
                <DropdownMenuItem key={project.id} onClick={() => setNewChatProject(project.id)} className="py-1.5">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate">{project.name}</span>
                    <span className="truncate font-mono text-[11px] text-muted-foreground">
                      {projectLocation(project)}
                    </span>
                  </span>
                  {project.id === newChatProject?.id ? <Check className="size-4 shrink-0 text-accent-blue" /> : null}
                </DropdownMenuItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuItem onClick={() => setAdding(true)}>
              <FolderPlus />
              New project…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      {newChatProject?.branch ? <BranchLabel branch={newChatProject.branch} /> : null}

      <NewProjectDialog open={adding} onOpenChange={setAdding} />
    </div>
  )
}

/** Read-only: the agent can switch branches itself; the desk only reports where the folder is. */
export function BranchLabel({ branch }: { branch: string }) {
  return (
    <span
      title={`Checked-out branch: ${branch}`}
      className="inline-flex h-7 min-w-0 items-center gap-1 px-2 font-mono text-[12px] text-muted-foreground"
    >
      <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{branch}</span>
    </span>
  )
}
