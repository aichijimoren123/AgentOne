import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

type SidebarNavItemProps = {
  icon: ReactNode
  label: string
  active?: boolean
  onClick: () => void
}

export function SidebarNavItem({ icon, label, active = false, onClick }: SidebarNavItemProps) {
  return (
    <button
      type="button"
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={cn(
        'flex h-9 w-full items-center gap-2.5 rounded-lg px-3 text-left text-[14px] transition-colors [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-foreground/70',
        active ? 'bg-sidebar-accent font-medium' : 'hover:bg-black/[0.04]',
      )}
    >
      {icon}
      {label}
    </button>
  )
}
