import { useState } from 'react'
import { FolderPlus, Plus, Search, ServerOff } from 'lucide-react'
import { currentTerminal } from '@/api/endpoints'
import {
  MOBILE_SESSIONS_STATE,
  navigate,
  useHashRoute,
  workspaceSessionsPath,
  newChatEntryOpen,
} from '@/hooks/use-hash-route'
import { NewWorkspaceSheet } from '@/components/projects/NewWorkspaceSheet'
import { formatRelative } from '@/lib/time'
import { useChat } from '@/state/chat-context'
import { useDeviceSheet } from '@/state/device-choice'
import { useTerminals } from '@/state/terminal-context'
import { PhoneCircleButton } from './phone-controls'
import { DevicePicker } from './DevicePicker'
import { PhoneAvatar } from './PhoneToolbar'
import { PhoneNewChat } from './PhoneNewChat'
import { WorkspaceRow } from './WorkspaceRow'
import { Sheet } from '@/components/common/Sheet'

type MobileWorkspacesProps = {
  searchOpen: boolean
  onSearchOpenChange: (open: boolean) => void
}

/**
 * Phone page for one device's workspaces (its projects), and where the app opens: on a hub, on the device last
 * picked. The account and the device picker are on the left. A workspace opens that workspace's sessions.
 */
export function MobileWorkspaces({ searchOpen, onSearchOpenChange }: MobileWorkspacesProps) {
  const { projects, sessions, sessionsLoaded } = useChat()
  const { hub, current } = useTerminals()
  const loading = !sessionsLoaded && projects.length === 0
  const offline = hub && current !== null && !current.online ? current : null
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
          <DevicePicker />
          {offline ? null : (
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <PhoneCircleButton label="Search" onClick={() => onSearchOpenChange(true)}>
                <Search className="size-[18px]" aria-hidden="true" />
              </PhoneCircleButton>
              <PhoneCircleButton label="Add workspace" onClick={() => setAdding(true)}>
                <Plus className="size-5" aria-hidden="true" strokeWidth={2} />
              </PhoneCircleButton>
            </div>
          )}
        </header>

        {offline ? (
          <div role="status" className="flex flex-1 flex-col items-center justify-center px-8 pb-24 text-center">
            <ServerOff className="size-10 text-faint" aria-hidden="true" strokeWidth={1.5} />
            <h1 className="pt-4 text-title-3 font-semibold break-words text-foreground">{offline.label} is offline</h1>
            <p className="pt-1 text-subhead text-muted-foreground">
              Its workspaces and chats show here once it reconnects.{' '}
              {offline.lastSeenAt ? `Last seen ${formatRelative(offline.lastSeenAt)}.` : null}
            </p>
            <button
              type="button"
              onClick={() => useDeviceSheet.getState().show()}
              className="mt-6 h-11 rounded-full bg-control-fill px-5 text-body font-medium text-foreground transition-colors select-none active:bg-foreground/12 active:duration-0"
            >
              Choose Another Device
            </button>
          </div>
        ) : (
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
              {loading ? null : (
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
              )}
            </ul>
            {projects.length === 0 ? (
              <p className="px-5 py-6 text-subhead text-muted-foreground">
                {loading ? 'Loading…' : 'No workspaces on this host yet.'}
              </p>
            ) : null}
          </div>
        )}
      </div>

      {/* An offline device cannot start a chat; one already being written stays. */}
      {offline && !newChatOpen ? null : <PhoneNewChat open={newChatOpen} onOpenChange={setNewChatOpen} />}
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
