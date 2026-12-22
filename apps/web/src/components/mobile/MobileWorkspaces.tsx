import { useState } from 'react'
import { ChevronRight, Folder, FolderPlus, Home, Plus, Search } from 'lucide-react'
import { currentTerminal } from '@/api/endpoints'
import {
  MOBILE_SESSIONS_STATE,
  navigate,
  useHashRoute,
  workspaceSessionsPath,
  newChatEntryOpen,
} from '@/hooks/use-hash-route'
import { NewWorkspaceSheet } from '@/components/projects/NewWorkspaceSheet'
import { useChat } from '@/state/chat-context'
import type { Project } from '@/types'
import { PhoneCircleButton } from './phone-controls'
import { PhoneAvatar } from './PhoneToolbar'
import { PhoneNewChat } from './PhoneNewChat'
import { Sheet } from '@/components/common/Sheet'

type MobileWorkspacesProps = {
  searchOpen: boolean
  onSearchOpenChange: (open: boolean) => void
}

/**
 * Phone page for one host's workspaces (its projects). The avatar stays on the left; browser Back
 * returns to the host list. A workspace opens that workspace's sessions.
 */
export function MobileWorkspaces({ searchOpen, onSearchOpenChange }: MobileWorkspacesProps) {
  const { projects, sessions } = useChat()
  const route = useHashRoute()
  const [adding, setAdding] = useState(false)
  const [newChatOpen, setNewChatOpen] = useState(newChatEntryOpen)
  const [query, setQuery] = useState('')
  const terminalId = route.name === 'chat' ? (route.hostId ?? currentTerminal()) : currentTerminal()
  const needle = query.trim().toLowerCase()
  const matches = needle ? projects.filter((project) => project.name.toLowerCase().includes(needle)) : projects

  function openWorkspace(projectId: string) {
    onSearchOpenChange(false)
    setQuery('')
    navigate(workspaceSessionsPath(projectId, terminalId), { state: MOBILE_SESSIONS_STATE })
  }

  return (
    <div data-phone-screen="workspaces" className="relative flex h-full min-h-0 flex-col bg-grouped text-foreground">
      <div data-phone-list-behind="" inert={newChatOpen ? true : undefined} className="flex min-h-0 flex-1 flex-col">
        <header className="flex items-center gap-2 px-4 pt-[max(0.375rem,env(safe-area-inset-top,0px))] pb-2">
          <PhoneAvatar />
          <div className="ml-auto flex items-center gap-1">
            <PhoneCircleButton label="Search" onClick={() => onSearchOpenChange(true)}>
              <Search className="size-[18px]" aria-hidden="true" />
            </PhoneCircleButton>
            <PhoneCircleButton label="Add workspace" onClick={() => setAdding(true)}>
              <Plus className="size-5" aria-hidden="true" strokeWidth={2} />
            </PhoneCircleButton>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto pb-32">
          <h1 className="px-5 pt-[22px] pb-2 text-subhead font-normal text-muted-foreground">Workspaces</h1>
          <ul>
            {projects.map((project) => (
              <WorkspaceRow
                key={project.id}
                project={project}
                count={sessions.filter((session) => session.projectId === project.id).length}
                onOpen={() => openWorkspace(project.id)}
              />
            ))}
            <li>
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="flex h-[54px] w-full items-center gap-3 pr-4 pl-5 text-left transition-colors active:bg-foreground/12 active:duration-0"
              >
                <FolderPlus className="size-[22px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
                <span className="min-w-0 flex-1 truncate text-body text-muted-foreground">Add Workspace</span>
              </button>
            </li>
          </ul>
          {projects.length === 0 ? (
            <p className="px-5 py-6 text-subhead text-muted-foreground">No workspaces on this host yet.</p>
          ) : null}
        </div>
      </div>

      <PhoneNewChat open={newChatOpen} onOpenChange={setNewChatOpen} />
      <Sheet
        open={searchOpen}
        onOpenChange={(open) => {
          onSearchOpenChange(open)
          if (!open) setQuery('')
        }}
        title="Search"
        header={
          <label className="flex h-11 items-center gap-2 rounded-xl bg-muted px-3">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              value={query}
              placeholder="Workspaces..."
              aria-label="Search workspaces"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        }
      >
        <ul>
          {matches.map((project) => (
            <li key={project.id}>
              <button
                type="button"
                onClick={() => openWorkspace(project.id)}
                className="flex min-h-14 w-full items-center px-sheet text-left text-body text-foreground transition-colors active:bg-foreground/12 active:duration-0"
              >
                <span className="truncate">{project.name}</span>
              </button>
            </li>
          ))}
        </ul>
        {matches.length === 0 ? (
          <p className="px-sheet py-6 text-center text-subhead text-muted-foreground">No matching workspaces</p>
        ) : null}
      </Sheet>
      <NewWorkspaceSheet open={adding} onOpenChange={setAdding} onAdded={openWorkspace} />
    </div>
  )
}

function WorkspaceRow({ project, count, onOpen }: { project: Project; count: number; onOpen: () => void }) {
  const Icon = project.branch !== null ? Folder : Home
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex h-[54px] w-full items-center gap-3 pr-4 pl-5 text-left transition-colors active:bg-foreground/12 active:duration-0"
      >
        <Icon className="size-[22px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate text-body font-normal text-foreground">{project.name}</span>
        {count > 0 ? <span className="shrink-0 text-subhead text-muted-foreground tabular-nums">{count}</span> : null}
        <ChevronRight className="size-[18px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
      </button>
      <div className="mr-5 ml-[54px] h-px bg-border-subtle" />
    </li>
  )
}
