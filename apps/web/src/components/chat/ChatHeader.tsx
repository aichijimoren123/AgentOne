import type { CSSProperties, RefObject } from 'react'
import { ArrowLeft, Menu, PanelLeft, PanelRight, SquarePen } from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import { cn } from '@/lib/utils'
import { MOBILE_STACK_STATE, chatRoutePath, navigate, newChatRoutePath, useHashRoute } from '@/hooks/use-hash-route'
import { useChat } from '@/state/chat-context'

type ChatHeaderProps = {
  sidebarOpen: boolean
  sidebarDuration?: string
  openSidebarRef?: RefObject<HTMLButtonElement | null>
  onOpenSidebar: () => void
  /** Whether the side panel is open: the toggle at the header's right edge opens or closes it. */
  panelOpen: boolean
  /** The toggle steps aside only when the panel is maximized and covers the conversation. */
  hidePanelToggle?: boolean
  panelDuration?: string
  panelToggleRef?: RefObject<HTMLButtonElement | null>
  onTogglePanel: () => void
  /** Phone chat page: returns to the session list instead of opening a sidebar. */
  onBack?: () => void
  /** Phone conversation: safe-area header and a menu icon that reopens the sidebar. */
  phone?: boolean
  /** Phone new-chat control. Desktop keeps its own route. */
  onNewChat?: () => void
}

export function ChatHeader({
  sidebarOpen,
  sidebarDuration = '0ms',
  openSidebarRef,
  onOpenSidebar,
  panelOpen,
  hidePanelToggle = false,
  panelDuration = '0ms',
  panelToggleRef,
  onTogglePanel,
  onBack,
  phone = false,
  onNewChat,
}: ChatHeaderProps) {
  const { activeSession: session, startNewChat } = useChat()
  // Off the chat route (e.g. code review) the header carries no chat title.
  const activeSession = useHashRoute().name === 'chat' ? session : null

  function beginNewChat() {
    if (onNewChat) {
      onNewChat()
      return
    }
    if (onBack) {
      startNewChat()
      navigate(newChatRoutePath(), { state: MOBILE_STACK_STATE })
      return
    }
    navigate(chatRoutePath())
    startNewChat()
  }

  return (
    <header
      className={cn(
        'flex shrink-0 items-center gap-1.5 px-3',
        onBack || phone ? 'h-[calc(3rem+env(safe-area-inset-top,0px))] pt-[env(safe-area-inset-top,0px)]' : 'h-12',
      )}
    >
      {onBack ? (
        <div className="flex shrink-0 items-center gap-0.5">
          <IconButton label="Back" data-touch-icon="" className="touch:size-11" onClick={onBack}>
            <ArrowLeft />
          </IconButton>
          <IconButton
            label="New chat"
            shortcut="⌘⇧O"
            data-touch-icon=""
            className="touch:size-11"
            onClick={beginNewChat}
          >
            <SquarePen />
          </IconButton>
        </div>
      ) : (
        <div
          aria-hidden={phone ? undefined : sidebarOpen || undefined}
          inert={phone ? undefined : sidebarOpen || undefined}
          style={{ '--sidebar-duration': sidebarDuration } as CSSProperties}
          className={cn(
            'flex shrink-0 items-center gap-0.5',
            phone
              ? 'w-auto'
              : cn(
                  'overflow-hidden transition-[width,margin-right,opacity,transform] duration-(--sidebar-duration) ease-(--ease-continuity) motion-reduce:transition-opacity motion-reduce:duration-150',
                  sidebarOpen
                    ? 'pointer-events-none -mr-1.5 w-0 -translate-x-2 opacity-0 motion-reduce:translate-x-0'
                    : 'w-[58px] touch:w-[90px] translate-x-0 opacity-100',
                ),
          )}
        >
          <IconButton
            ref={openSidebarRef}
            label="Open sidebar"
            shortcut="⌘B"
            data-touch-icon=""
            className="touch:size-11"
            onClick={onOpenSidebar}
          >
            {phone ? <Menu /> : <PanelLeft />}
          </IconButton>
          <IconButton
            label="New chat"
            shortcut="⌘⇧O"
            data-touch-icon=""
            className="touch:size-11"
            onClick={beginNewChat}
          >
            <SquarePen />
          </IconButton>
        </div>
      )}
      {activeSession ? (
        <div className="flex min-w-0 items-baseline gap-2 px-1.5">
          <h1 className="min-w-0 truncate text-sm font-medium text-foreground">{activeSession.title}</h1>
          <span className="hidden shrink-0 text-[12px] text-muted-foreground sm:inline">
            {activeSession.projectName}
          </span>
        </div>
      ) : null}
      {/* Sits at the conversation's right edge, not the window's: when the panel opens it rides along with
          that edge and stays as the close button. */}
      <div
        aria-hidden={hidePanelToggle || undefined}
        inert={hidePanelToggle || undefined}
        style={{ '--panel-duration': panelDuration } as CSSProperties}
        className={cn(
          'ml-auto flex shrink-0 items-center overflow-hidden transition-[width,opacity,transform] duration-(--panel-duration) ease-(--ease-continuity) motion-reduce:transition-opacity motion-reduce:duration-150',
          hidePanelToggle
            ? 'pointer-events-none w-0 translate-x-2 opacity-0 motion-reduce:translate-x-0'
            : 'w-7 touch:w-11 translate-x-0 opacity-100',
        )}
      >
        <IconButton
          ref={panelToggleRef}
          label={panelOpen ? 'Close side panel' : 'Open side panel'}
          shortcut="⌘⌥B"
          data-touch-icon=""
          className="touch:size-11"
          onClick={onTogglePanel}
        >
          <PanelRight />
        </IconButton>
      </div>
    </header>
  )
}
