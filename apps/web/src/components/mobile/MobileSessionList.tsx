import { useState } from 'react'
import { ChevronRight, Folder, FolderPlus, Home, Mic, Plus } from 'lucide-react'
import { currentTerminal } from '@/api/endpoints'
import { NewProjectDialog } from '@/components/projects/NewProjectDialog'
import { MOBILE_STACK_STATE, navigate, newChatRoutePath, useHashRoute } from '@/hooks/use-hash-route'
import { useChat } from '@/state/chat-context'
import type { Project } from '@/types'
import { PhoneToolbar } from './PhoneToolbar'

/**
 * Phone page after a host is open. Projects have no separate record in AgentOne, so that section
 * only offers the existing new-project dialog. Workspaces are the host's projects; the count is
 * how many chats each one has. The composer starts a new chat on the existing thread page.
 */
export function MobileSessionList() {
  const { projects, sessions, startNewChat } = useChat()
  const route = useHashRoute()
  const [creating, setCreating] = useState(false)
  const terminalId = route.name === 'chat' ? (route.hostId ?? currentTerminal()) : currentTerminal()

  function startChat() {
    startNewChat()
    navigate(newChatRoutePath(terminalId), { state: MOBILE_STACK_STATE })
  }

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-shell text-foreground">
      <PhoneToolbar />
      <div className="min-h-0 flex-1 overflow-y-auto pb-28">
        <section aria-labelledby="phone-projects">
          <h2 id="phone-projects" className="px-4 pt-3 pb-1 text-[17px] font-medium text-muted-foreground">
            Projects
          </h2>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="flex w-full items-center gap-3 px-4 text-left active:bg-foreground/6"
          >
            <Plus className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="flex min-h-14 flex-1 items-center border-b border-border-subtle text-[17px] text-muted-foreground">
              New Project
            </span>
          </button>
        </section>

        <section aria-labelledby="phone-workspaces" className="mt-4">
          <h2 id="phone-workspaces" className="px-4 pt-2 pb-1 text-[17px] font-medium text-muted-foreground">
            Workspaces
          </h2>
          <ul>
            {projects.map((project) => (
              <WorkspaceRow
                key={project.id}
                project={project}
                count={sessions.filter((session) => session.projectId === project.id).length}
              />
            ))}
            <li>
              <div className="flex w-full items-center gap-3 px-4">
                <FolderPlus className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="flex min-h-14 flex-1 items-center text-[17px] text-muted-foreground">
                  Add Workspace
                </span>
              </div>
            </li>
          </ul>
        </section>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]">
        <button
          type="button"
          data-new-chat-bar=""
          onClick={startChat}
          className="pointer-events-auto flex min-h-12 w-full items-center gap-2 rounded-full bg-white px-2 text-left text-muted-foreground shadow-[0_8px_28px_-12px_rgb(10_10_12/0.35)] ring-1 ring-ink/8 active:bg-foreground/6"
        >
          <span className="flex size-10 items-center justify-center text-muted-foreground">
            <Plus className="size-5" aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1 truncate text-[16px] text-muted-foreground">Plan, ask, build...</span>
          <Mic className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <Waveform />
          </span>
        </button>
      </div>

      <NewProjectDialog open={creating} onOpenChange={setCreating} />
    </div>
  )
}

function WorkspaceRow({ project, count }: { project: Project; count: number }) {
  const repo = project.branch !== null
  const Icon = repo ? Folder : Home
  return (
    <li>
      <div className="flex w-full items-center gap-3 px-4">
        <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="flex min-h-14 min-w-0 flex-1 items-center gap-2 border-b border-border-subtle">
          <span className="min-w-0 flex-1 truncate text-[17px] text-foreground">{project.name}</span>
          {count > 0 ? <span className="text-[15px] text-muted-foreground tabular-nums">{count}</span> : null}
          <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
        </span>
      </div>
    </li>
  )
}

function Waveform() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
      <path
        d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}
