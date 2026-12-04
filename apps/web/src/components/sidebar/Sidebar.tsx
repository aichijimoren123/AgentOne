import { useState, type CSSProperties, type Ref, type RefObject } from 'react'
import { Blocks, GitPullRequestArrow, SquarePen } from 'lucide-react'
import { cn } from '@/lib/utils'
import { navigate, useHashRoute } from '@/hooks/use-hash-route'
import { useChat } from '@/state/chat-context'
import { TerminalSwitcher } from '@/components/terminals/TerminalSwitcher'
import { SessionList } from './SessionList'
import { SessionListHeader } from './SessionListHeader'
import { SessionSearch } from './SessionSearch'
import { SidebarHeader } from './SidebarHeader'
import { SidebarNavItem } from './SidebarNavItem'
import { UserMenu } from './UserMenu'

type SidebarProps = {
  ref?: Ref<HTMLElement>
  style?: CSSProperties
  className?: string
  inert?: boolean
  ariaHidden?: boolean
  closeButtonRef?: RefObject<HTMLButtonElement | null>
  searchOpen?: boolean
  onSearchOpenChange?: (open: boolean) => void
  onCollapse: () => void
  /** Called after the user picks a chat, so a mobile drawer can close. */
  onNavigate: () => void
}

export function Sidebar({
  ref,
  style,
  className,
  inert,
  ariaHidden,
  closeButtonRef,
  searchOpen: controlledSearchOpen,
  onSearchOpenChange,
  onCollapse,
  onNavigate,
}: SidebarProps) {
  const { activeSessionId, startNewChat, openSession } = useChat()
  const route = useHashRoute()
  const onChat = route.name === 'chat'
  const [internalSearchOpen, setInternalSearchOpen] = useState(false)
  const [query, setQuery] = useState('')

  const searchOpen = controlledSearchOpen ?? internalSearchOpen
  const setSearchOpen = (next: boolean) => {
    setInternalSearchOpen(next)
    onSearchOpenChange?.(next)
  }

  function closeSearch() {
    setSearchOpen(false)
    setQuery('')
  }

  return (
    <aside
      ref={ref}
      style={style}
      aria-label="Chats"
      aria-hidden={ariaHidden || undefined}
      inert={inert || undefined}
      className={cn('flex w-[272px] shrink-0 flex-col bg-sidebar text-sidebar-foreground', className)}
    >
      <SidebarHeader
        searchOpen={searchOpen}
        closeButtonRef={closeButtonRef}
        onCollapse={onCollapse}
        onToggleSearch={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
      />

      <TerminalSwitcher />

      <nav aria-label="Primary" className="flex flex-col gap-1 px-2">
        <SidebarNavItem
          icon={<SquarePen />}
          label="New Chat"
          shortcut="⌘⇧O"
          vessel
          active={onChat && activeSessionId === null}
          onClick={() => {
            navigate('')
            startNewChat()
            onNavigate()
          }}
        />
        <SidebarNavItem
          icon={<GitPullRequestArrow />}
          label="Code review"
          active={route.name === 'review'}
          onClick={() => {
            navigate('/review')
            onNavigate()
          }}
        />
        <SidebarNavItem
          icon={<Blocks />}
          label="Plugins"
          active={route.name === 'plugins'}
          onClick={() => {
            navigate('/plugins')
            onNavigate()
          }}
        />
      </nav>

      {searchOpen ? <SessionSearch value={query} onChange={setQuery} onClose={closeSearch} /> : null}

      <SessionListHeader />

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <SessionList
          query={query}
          showActive={onChat}
          onSelect={(id) => {
            navigate('')
            openSession(id)
            onNavigate()
          }}
          onNewChat={(projectId) => {
            navigate('')
            startNewChat(projectId)
            onNavigate()
          }}
        />
      </div>

      <UserMenu />
    </aside>
  )
}
