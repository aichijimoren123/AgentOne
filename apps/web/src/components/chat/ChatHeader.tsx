import { PanelLeft, SquarePen } from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import { useChat } from '@/state/chat-context'

type ChatHeaderProps = {
  sidebarOpen: boolean
  onOpenSidebar: () => void
}

export function ChatHeader({ sidebarOpen, onOpenSidebar }: ChatHeaderProps) {
  const { activeSession, startNewChat } = useChat()

  return (
    <header className="flex h-12 shrink-0 items-center gap-1 px-3">
      {sidebarOpen ? null : (
        <>
          <IconButton label="Open sidebar" onClick={onOpenSidebar}>
            <PanelLeft />
          </IconButton>
          <IconButton label="New chat" onClick={() => startNewChat()}>
            <SquarePen />
          </IconButton>
        </>
      )}
      {activeSession ? (
        <h1 className="ml-1 min-w-0 truncate rounded-lg bg-black/[0.045] px-2.5 py-1 text-[13px] leading-5">
          {activeSession.title}
        </h1>
      ) : null}
    </header>
  )
}
