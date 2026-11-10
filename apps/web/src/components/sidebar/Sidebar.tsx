import { useState } from 'react'
import { Settings, SquarePen } from 'lucide-react'
import { navigate } from '@/hooks/use-hash-route'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { ProjectList } from './ProjectList'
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
        <SidebarNavItem icon={<Settings />} label="Settings" onClick={() => navigate('/settings')} />
      </nav>

      {searchOpen ? <SessionSearch value={query} onChange={setQuery} onClose={closeSearch} /> : null}

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {query.trim() ? null : <ProjectList onNavigate={onNavigate} />}
        <SessionList
          query={query}
          onSelect={(id) => {
            openSession(id)
            onNavigate()
          }}
        />
      </div>

      <UserMenu />
    </aside>
  )
}
