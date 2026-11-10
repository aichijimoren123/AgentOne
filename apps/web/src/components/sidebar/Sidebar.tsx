import { useState } from 'react'
import { SquarePen } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { SessionList } from './SessionList'
import { SessionSearch } from './SessionSearch'
import { SidebarHeader } from './SidebarHeader'
import { SidebarNavItem } from './SidebarNavItem'
import { UserMenu } from './UserMenu'

type SidebarProps = {
  className?: string
  onCollapse: () => void
  /** Called after the user picks a chat, so a mobile drawer can close. */
  onNavigate: () => void
}

export function Sidebar({ className, onCollapse, onNavigate }: SidebarProps) {
  const { activeSessionId, startNewChat, openSession } = useChat()
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')

  function closeSearch() {
    setSearchOpen(false)
    setQuery('')
  }

  return (
    <aside
      aria-label="Chats"
      className={cn(
        'flex w-[272px] shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground',
        className,
      )}
    >
      <SidebarHeader
        searchOpen={searchOpen}
        onCollapse={onCollapse}
        onToggleSearch={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
      />

      <nav aria-label="Primary" className="px-2">
        <SidebarNavItem
          icon={<SquarePen />}
          label="New Chat"
          active={activeSessionId === null}
          onClick={() => {
            startNewChat()
            onNavigate()
          }}
        />
      </nav>

      {searchOpen ? <SessionSearch value={query} onChange={setQuery} onClose={closeSearch} /> : null}

      <SessionList
        query={query}
        onSelect={(id) => {
          openSession(id)
          onNavigate()
        }}
      />

      <UserMenu />
    </aside>
  )
}
