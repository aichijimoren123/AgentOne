import { useState } from 'react'
import { ChevronRight, Folder, Home, Plus, Search } from 'lucide-react'
import { currentTerminal } from '@/api/endpoints'
import {
  MOBILE_SESSIONS_STATE,
  MOBILE_STACK_STATE,
  navigate,
  useHashRoute,
  workspaceSessionsPath,
} from '@/hooks/use-hash-route'
import { NewProjectDialog } from '@/components/projects/NewProjectDialog'
import { useChat } from '@/state/chat-context'
import type { Project } from '@/types'
import { PhoneCircleButton } from './phone-controls'
import { PhoneAvatar } from './PhoneToolbar'
import { PhoneComposer } from './PhoneComposer'
import { PhoneSheet } from './PhoneSheet'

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
  const [composerOpen, setComposerOpen] = useState(false)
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
    <div data-phone-screen="workspaces" className="relative flex h-full min-h-0 flex-col bg-[#f7f7f7] text-[#1a1a1a]">
      <div inert={composerOpen ? true : undefined} className="flex min-h-0 flex-1 flex-col">
        <header className="flex items-center gap-2 px-4 pt-[max(0.375rem,env(safe-area-inset-top,0px))] pb-2">
          <PhoneAvatar />
          <div className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() => navigate('/review', { state: MOBILE_STACK_STATE })}
              className="flex h-10 items-center rounded-full border border-[#e4e4e4] bg-[#fcfcfc] px-3.5 text-[15px] font-medium text-[#1a1a1a] active:bg-[#f3f3f3]"
            >
              In Review
            </button>
            <PhoneCircleButton label="Search" onClick={() => onSearchOpenChange(true)}>
              <Search className="size-[18px]" aria-hidden="true" />
            </PhoneCircleButton>
            <PhoneCircleButton label="Add workspace" onClick={() => setAdding(true)}>
              <Plus className="size-5" aria-hidden="true" strokeWidth={2} />
            </PhoneCircleButton>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto pb-32">
          <h1 className="px-5 pt-[22px] pb-2 text-[15px] leading-5 font-normal text-[#6f6f6f]">Workspaces</h1>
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
                className="flex h-[54px] w-full items-center gap-3 pr-4 pl-5 text-left active:bg-black/4"
              >
                <Plus className="size-[22px] shrink-0 text-[#c5c5c8]" aria-hidden="true" strokeWidth={1.75} />
                <span className="min-w-0 flex-1 truncate text-[17px] text-[#8a8a8e]">Add Workspace</span>
              </button>
            </li>
          </ul>
          {projects.length === 0 ? (
            <p className="px-5 py-6 text-[15px] text-[#8a8a8e]">No workspaces on this host yet.</p>
          ) : null}
        </div>
      </div>

      <PhoneComposer expanded={composerOpen} onExpandedChange={setComposerOpen} />
      <PhoneSheet
        open={searchOpen}
        onOpenChange={(open) => {
          onSearchOpenChange(open)
          if (!open) setQuery('')
        }}
        title="Search"
      >
        <div className="px-4 pb-2">
          <label className="flex h-11 items-center gap-2 rounded-xl bg-[#f2f2f3] px-3">
            <Search className="size-4 shrink-0 text-[#8a8a8e]" aria-hidden="true" />
            <input
              type="search"
              value={query}
              placeholder="Workspaces..."
              aria-label="Search workspaces"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent text-[16px] text-[#1a1a1a] outline-none placeholder:text-[#b0b0b0] [&::-webkit-search-cancel-button]:hidden"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
        <ul>
          {matches.map((project) => (
            <li key={project.id}>
              <button
                type="button"
                onClick={() => openWorkspace(project.id)}
                className="flex min-h-14 w-full items-center px-4 text-left text-[17px] text-[#1a1a1a] active:bg-black/4"
              >
                <span className="truncate">{project.name}</span>
              </button>
            </li>
          ))}
        </ul>
        {matches.length === 0 ? <p className="px-4 py-6 text-center text-[15px] text-[#8a8a8e]">No matching workspaces</p> : null}
      </PhoneSheet>
      <NewProjectDialog open={adding} onOpenChange={setAdding} />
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
        className="flex h-[54px] w-full items-center gap-3 pr-4 pl-5 text-left active:bg-black/4"
      >
        <Icon className="size-[22px] shrink-0 text-[#c5c5c8]" aria-hidden="true" strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate text-[17px] font-normal text-[#141414]">{project.name}</span>
        {count > 0 ? <span className="shrink-0 text-[15px] text-[#8a8a8e] tabular-nums">{count}</span> : null}
        <ChevronRight className="size-[18px] shrink-0 text-[#c5c5c8]" aria-hidden="true" strokeWidth={1.75} />
      </button>
      <div className="mr-5 ml-[54px] h-px bg-[#eee]" />
    </li>
  )
}
