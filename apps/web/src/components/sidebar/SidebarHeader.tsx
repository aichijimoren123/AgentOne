import { PanelLeft, Search } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { IconButton } from '@/components/common/IconButton'

type SidebarHeaderProps = {
  searchOpen: boolean
  onCollapse: () => void
  onToggleSearch: () => void
}

export function SidebarHeader({ searchOpen, onCollapse, onToggleSearch }: SidebarHeaderProps) {
  return (
    <div className="flex h-12 shrink-0 items-center justify-between pr-2.5 pl-4">
      <Logo className="size-[22px]" />
      <div className="flex items-center gap-0.5">
        <IconButton label="Close sidebar" onClick={onCollapse}>
          <PanelLeft />
        </IconButton>
        <IconButton
          label="Search chats"
          aria-pressed={searchOpen}
          className={searchOpen ? 'bg-black/5 text-foreground' : undefined}
          onClick={onToggleSearch}
        >
          <Search />
        </IconButton>
      </div>
    </div>
  )
}
