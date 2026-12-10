import type { ReactNode } from 'react'
import { trayVesselButton } from '@/components/common/tray'
import { cn } from '@/lib/utils'

type SidebarNavItemProps = {
  icon: ReactNode
  label: string
  shortcut?: string
  active?: boolean
  /** A white vessel button on the tray (New Chat) instead of a plain row. */
  vessel?: boolean
  onClick: () => void
}

export function SidebarNavItem({
  icon,
  label,
  shortcut,
  active = false,
  vessel = false,
  onClick,
}: SidebarNavItemProps) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      data-sidebar-row=""
      className={cn(
        'group/nav flex h-8 w-full touch:h-11 items-center gap-2.5 rounded-lg px-2.5 text-left text-[15px] transition-colors md:text-sm active:duration-0 active:bg-foreground/12 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-foreground/70',
        vessel
          ? cn(trayVesselButton, 'mb-1 h-[34px] touch:h-11', active && 'font-medium md:font-normal')
          : active
            ? 'bg-sidebar-accent font-medium text-foreground md:font-normal'
            : 'hoverable:hover:bg-surface-hover',
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {shortcut ? (
        <kbd className="hidden font-sans text-xs font-normal text-muted-foreground opacity-0 transition-opacity group-hover/nav:opacity-100 md:inline">
          {shortcut}
        </kbd>
      ) : null}
    </button>
  )
}
