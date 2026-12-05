import { LogOut, Settings } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { trayVesselButton } from '@/components/common/tray'
import { navigate } from '@/hooks/use-hash-route'
import { cn } from '@/lib/utils'
import { useAuth } from '@/state/auth-context'

/** The paired device at the foot of the sidebar, with a menu to unpair it. */
export function UserMenu() {
  const { me, logout } = useAuth()
  const label = me?.device.label ?? 'This browser'

  return (
    <div className="shrink-0 p-2" style={{ viewTransitionName: 'user-menu' }}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className={cn(trayVesselButton, 'flex h-10 w-full items-center gap-2.5 px-2 text-left text-sm')}
            />
          }
        >
          <span
            aria-hidden="true"
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-blue-subtle text-xs font-semibold text-accent-blue ring-1 ring-inset ring-accent-blue/15"
          >
            {initial(label)}
          </span>
          <span className="min-w-0 flex-1 truncate">{label}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={6}>
          <DropdownMenuGroup>
            <DropdownMenuLabel>Agent Desk {me?.version ? `v${me.version}` : ''}</DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuItem onClick={() => navigate('/settings')}>
            <Settings />
            Settings
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={() => void logout()}>
            <LogOut />
            Unpair this browser
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function initial(label: string) {
  return Array.from(label.trim())[0]?.toUpperCase() ?? '?'
}
