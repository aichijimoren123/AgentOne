import type { ReactNode, RefObject } from 'react'
import { PanelLeft, Search } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { IconButton } from '@/components/common/IconButton'

type SidebarHeaderProps = {
  searchOpen: boolean
  closeButtonRef?: RefObject<HTMLButtonElement | null>
  searchButtonRef?: RefObject<HTMLButtonElement | null>
  onCollapse: () => void
  onToggleSearch: () => void
  /** Hidden on the mobile session-list page, which is not a drawer. */
  showCollapse?: boolean
  /** Extra control at the right of the header, such as the account avatar on the phone list. */
  trailing?: ReactNode
}

export function SidebarHeader({
  searchOpen,
  closeButtonRef,
  searchButtonRef,
  onCollapse,
  onToggleSearch,
  showCollapse = true,
  trailing,
}: SidebarHeaderProps) {
  return (
    <div className="flex h-12 shrink-0 items-center justify-between pr-2.5 pl-4">
      <Logo className="size-[22px]" />
      <div className="flex items-center gap-0.5">
        {showCollapse ? (
          <IconButton
            ref={closeButtonRef}
            label="Close sidebar"
            shortcut="⌘B"
            data-touch-icon=""
            className="touch:size-11"
            onClick={onCollapse}
          >
            <PanelLeft />
          </IconButton>
        ) : null}
        <IconButton
          ref={searchButtonRef}
          label="Search chats"
          shortcut="⌘K"
          aria-pressed={searchOpen}
          data-touch-icon=""
          className={searchOpen ? 'touch:size-11 bg-surface-active text-foreground' : 'touch:size-11'}
          onClick={onToggleSearch}
        >
          <Search />
        </IconButton>
        {trailing}
      </div>
    </div>
  )
}
