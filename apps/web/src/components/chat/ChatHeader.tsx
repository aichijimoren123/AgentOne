import { PanelLeft, PanelRight, SquarePen } from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'

type ChatHeaderProps = {
  sidebarOpen: boolean
  onOpenSidebar: () => void
  panelOpen: boolean
  onOpenPanel: () => void
}

export function ChatHeader({ sidebarOpen, onOpenSidebar, panelOpen, onOpenPanel }: ChatHeaderProps) {
  const { activeSession, startNewChat } = useChat()

  return (
    <header className={cn('flex h-12 shrink-0 items-center gap-1.5 px-3', activeSession ? 'bg-background' : undefined)}>
      {sidebarOpen ? null : (
        <div className="flex items-center gap-0.5">
          <IconButton label="Open sidebar" shortcut="⌘B" onClick={onOpenSidebar}>
            <PanelLeft />
          </IconButton>
          <IconButton label="New chat" shortcut="⌘⇧O" onClick={() => startNewChat()}>
            <SquarePen />
          </IconButton>
        </div>
      )}
      {activeSession ? (
        <div className="flex min-w-0 items-baseline gap-2 px-1.5">
          <h1 className="min-w-0 truncate text-[14px] font-medium text-foreground">{activeSession.title}</h1>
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
