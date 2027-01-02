import { useMemo, useState } from 'react'
import { FolderPlus, Plus, ServerOff } from 'lucide-react'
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
import { useKeyboardInset } from '@/hooks/use-keyboard-inset'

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
  const [query, setQuery] = useState<string>(() => history.state?.workspaceSearch ?? '')
  const inset = useKeyboardInset(!offline)
  const terminalId = route.name === 'chat' ? (route.hostId ?? currentTerminal()) : currentTerminal()
  const needle = query.trim().toLowerCase()
  const matches = needle ? projects.filter((project) => project.name.toLowerCase().includes(needle)) : projects

  const counts = useMemo(() => {
    const result = new Map<string, number>()
    for (const { projectId } of sessions) result.set(projectId, (result.get(projectId) ?? 0) + 1)
    return result
  }, [sessions])

  function openWorkspace(projectId: string) {
    if (query || history.state?.workspaceSearch) history.replaceState({ ...history.state, workspaceSearch: query }, '')
    navigate(workspaceSessionsPath(projectId, terminalId), { state: MOBILE_SESSIONS_STATE })
  }

  return (
    <div data-phone-screen="workspaces" className="relative flex h-full min-h-0 flex-col bg-grouped text-foreground">
      <div
        data-phone-list-behind=""
        style={{ marginBottom: newChatOpen ? 0 : inset }}
        inert={newChatOpen ? true : undefined}
        className="flex min-h-0 flex-1 flex-col"
      >
        <header className="flex items-center gap-2 px-4 pt-[max(0.375rem,env(safe-area-inset-top,0px))] pb-2">
          <PhoneAvatar />
          <DevicePicker />
          {offline ? null : (
            <PhoneCircleButton className="ml-auto" label="Add workspace" onClick={() => setAdding(true)}>
              <Plus className="size-5" aria-hidden="true" strokeWidth={2} />
            </PhoneCircleButton>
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
              {matches.map((project) => (
                <WorkspaceRow
                  key={project.id}
                  project={project}
                  count={counts.get(project.id) ?? 0}
                  onOpen={() => openWorkspace(project.id)}
                />
              ))}
              {loading || needle ? null : (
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
            {matches.length === 0 ? (
              <p role="status" className="px-5 py-6 text-center text-subhead text-muted-foreground">
                {loading ? 'Loading…' : needle ? 'No matching workspaces' : 'No workspaces on this host yet.'}
              </p>
            ) : null}
          </div>
        )}
      </div>

      {/* An offline device cannot start a chat; one already being written stays. */}
      {offline && !newChatOpen ? null : (
        <PhoneNewChat
          open={newChatOpen}
          onOpenChange={setNewChatOpen}
          search={{ label: 'Search workspaces', query, onChange: setQuery, inset, searchOpen, onSearchOpenChange }}
        />
      )}
      <NewWorkspaceSheet open={adding} onOpenChange={setAdding} onAdded={openWorkspace} />
    </div>
  )
}
