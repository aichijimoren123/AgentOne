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
      className={cn(
        'group/nav flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm transition-colors [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-foreground/70',
        vessel
          ? cn(trayVesselButton, 'mb-1 h-[34px]', active && 'font-medium')
          : active
            ? 'bg-sidebar-accent font-medium text-foreground'
            : 'hover:bg-surface-hover',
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
