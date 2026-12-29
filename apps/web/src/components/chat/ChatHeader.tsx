import type { CSSProperties, RefObject } from 'react'
import { ArrowLeft, Copy, Ellipsis, MessageCircleQuestion, PanelLeft, PanelRight, SquarePen } from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { copyText } from '@/lib/clipboard'
import { worktreeCopies } from '@/lib/worktree'
import type { Session } from '@/types'
import { ForkChatItem } from './ForkChatItem'
import { cn } from '@/lib/utils'
import { MOBILE_STACK_STATE, chatRoutePath, navigate, newChatRoutePath, useHashRoute } from '@/hooks/use-hash-route'
import { openSideChat } from '@/state/side-chat'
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
}: ChatHeaderProps) {
  const { activeSession: session, startNewChat } = useChat()
  // Off the chat route (e.g. code review) the header carries no chat title.
  const activeSession = useHashRoute().name === 'chat' ? session : null

  return (
    <header
      className={cn(
        'flex shrink-0 items-center gap-1.5 px-3',
        onBack ? 'h-[calc(3rem+env(safe-area-inset-top,0px))] pt-[env(safe-area-inset-top,0px)]' : 'h-12',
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
            onClick={() => {
              startNewChat()
              navigate(newChatRoutePath(), { state: MOBILE_STACK_STATE })
            }}
          >
            <SquarePen />
          </IconButton>
        </div>
      ) : (
        <div
          aria-hidden={sidebarOpen || undefined}
          inert={sidebarOpen || undefined}
          style={{ '--sidebar-duration': sidebarDuration } as CSSProperties}
          className={cn(
            'flex shrink-0 items-center gap-0.5 overflow-hidden transition-[width,margin-right,opacity,transform] duration-(--sidebar-duration) ease-(--ease-continuity) motion-reduce:transition-opacity motion-reduce:duration-150',
            sidebarOpen
              ? 'pointer-events-none -mr-1.5 w-0 -translate-x-2 opacity-0 motion-reduce:translate-x-0'
              : 'w-[58px] touch:w-[90px] translate-x-0 opacity-100',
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
            <PanelLeft />
          </IconButton>
          <IconButton
            label="New chat"
            shortcut="⌘⇧O"
            data-touch-icon=""
            className="touch:size-11"
            onClick={() => {
              navigate(chatRoutePath())
              startNewChat()
            }}
          >
            <SquarePen />
          </IconButton>
        </div>
      )}
      {activeSession ? (
        <div className="flex min-w-0 items-baseline gap-2 px-1.5">
          <h1 className="min-w-0 truncate text-sm font-medium text-foreground max-md:text-headline max-md:font-semibold">
            {activeSession.title}
          </h1>
          <span className="hidden shrink-0 text-[12px] text-muted-foreground sm:inline">
            {activeSession.projectName}
          </span>
        </div>
      ) : null}
      {activeSession ? (
        <div className="ml-auto flex shrink-0 items-center">
          <IconButton label="Side Chat" onClick={() => openSideChat(activeSession)} className="touch:size-11">
            <MessageCircleQuestion />
          </IconButton>
          <ChatMoreMenu session={activeSession} />
        </div>
      ) : null}
      {/* Sits at the conversation's right edge, not the window's: when the panel opens it rides along with
          that edge and stays as the close button. */}
      <div
        aria-hidden={hidePanelToggle || undefined}
        inert={hidePanelToggle || undefined}
        style={{ '--panel-duration': panelDuration } as CSSProperties}
        className={cn(
          !activeSession && 'ml-auto',
          'flex shrink-0 items-center overflow-hidden transition-[width,opacity,transform] duration-(--panel-duration) ease-(--ease-continuity) motion-reduce:transition-opacity motion-reduce:duration-150',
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

/** The chat's More menu at the header's right: Fork chat, and for a chat in its own worktree, what to copy. */
function ChatMoreMenu({ session }: { session: Session }) {
  const item = 'gap-2.5 [&_svg]:text-foreground/70'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<IconButton label="More" data-touch-icon="" className="touch:size-11" tooltipSide="bottom" />}
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <ForkChatItem className={item} />
        {session.worktree ? (
          <>
            <DropdownMenuSeparator />
            {worktreeCopies(session).map((copy) => (
              <DropdownMenuItem
                key={copy.label}
                className={item}
                onClick={() => void copyText(copy.text).catch(() => {})}
              >
                <Copy aria-hidden="true" />
                {copy.label}
              </DropdownMenuItem>
            ))}
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
