import type { CSSProperties, RefObject } from 'react'
import { PanelLeft, PanelRight, SquarePen } from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import { cn } from '@/lib/utils'
import { navigate, useHashRoute } from '@/hooks/use-hash-route'
import { useChat } from '@/state/chat-context'

type ChatHeaderProps = {
  sidebarOpen: boolean
  sidebarDuration?: string
  openSidebarRef?: RefObject<HTMLButtonElement | null>
  onOpenSidebar: () => void
  panelOpen: boolean
  onOpenPanel: () => void
}

export function ChatHeader({
  sidebarOpen,
  sidebarDuration = '0ms',
  openSidebarRef,
  onOpenSidebar,
  panelOpen,
  onOpenPanel,
}: ChatHeaderProps) {
  const { activeSession: session, startNewChat } = useChat()
  // Off the chat route (e.g. code review) the header carries no chat title.
  const activeSession = useHashRoute().name === 'chat' ? session : null

  return (
    <header className="flex h-12 shrink-0 items-center gap-1.5 px-3">
      <div
        aria-hidden={sidebarOpen || undefined}
        inert={sidebarOpen || undefined}
        style={{ '--sidebar-duration': sidebarDuration } as CSSProperties}
        className={cn(
          'flex shrink-0 items-center gap-0.5 overflow-hidden transition-[width,margin-right,opacity,transform] duration-(--sidebar-duration) ease-(--ease-continuity) motion-reduce:transition-opacity motion-reduce:duration-150',
          sidebarOpen
            ? 'pointer-events-none -mr-1.5 w-0 -translate-x-2 opacity-0 motion-reduce:translate-x-0'
            : 'w-[58px] translate-x-0 opacity-100',
        )}
      >
        <IconButton ref={openSidebarRef} label="Open sidebar" shortcut="⌘B" onClick={onOpenSidebar}>
          <PanelLeft />
        </IconButton>
        <IconButton
          label="New chat"
          shortcut="⌘⇧O"
          onClick={() => {
            navigate('')
            startNewChat()
          }}
        >
          <SquarePen />
        </IconButton>
      </div>
      {activeSession ? (
        <div className="flex min-w-0 items-baseline gap-2 px-1.5">
          <h1 className="min-w-0 truncate text-sm font-medium text-foreground">{activeSession.title}</h1>
          <span className="hidden shrink-0 text-[12px] text-muted-foreground sm:inline">
            {activeSession.projectName}
          </span>
        </div>
      ) : null}
      {panelOpen ? null : (
        <IconButton label="Open side panel" shortcut="⌘⌥B" className="ml-auto" onClick={onOpenPanel}>
          <PanelRight />
        </IconButton>
      )}
    </header>
  )
}
