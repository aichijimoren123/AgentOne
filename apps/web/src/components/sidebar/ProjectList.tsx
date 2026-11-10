import { useState } from 'react'
import { Folder, Plus } from 'lucide-react'
import { NewProjectDialog } from '@/components/projects/NewProjectDialog'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'

/** Project folders. Picking one opens a new chat in it. */
export function ProjectList({ onNavigate }: { onNavigate: () => void }) {
  const { projects, activeSessionId, newChatProject, startNewChat } = useChat()
  const [adding, setAdding] = useState(false)

  return (
    <section aria-labelledby="projects-heading" className="mt-5">
      <h2 id="projects-heading" className="px-3 pb-1.5 text-[13px] text-muted-foreground">
        Projects
      </h2>
      <ul className="flex flex-col gap-px">
        {projects.map((project) => {
          const active = activeSessionId === null && project.id === newChatProject?.id && projects.length > 1
          return (
            <li key={project.id}>
              <button
                type="button"
                title={project.workspacePath}
                aria-current={active ? 'true' : undefined}
                onClick={() => {
                  startNewChat(project.id)
                  onNavigate()
                }}
                className={cn(
                  'flex h-8 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[13px] transition-colors',
                  active ? 'bg-black/[0.04]' : 'hover:bg-black/[0.04]',
                )}
              >
                <Folder className="size-4 shrink-0 text-foreground/60" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{project.name}</span>
              </button>
            </li>
          )
        })}
        <li>
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="flex h-8 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[13px] text-foreground/75 transition-colors hover:bg-black/[0.04] hover:text-foreground"
          >
            <Plus className="size-4 shrink-0 text-foreground/60" aria-hidden="true" />
            New Project
          </button>
        </li>
      </ul>
      <NewProjectDialog open={adding} onOpenChange={setAdding} onCreated={onNavigate} />
    </section>
  )
}
