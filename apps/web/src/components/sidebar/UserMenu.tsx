import { LogOut, Settings } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { navigate } from '@/hooks/use-hash-route'
import { useAuth } from '@/state/auth-context'

/** The paired device at the foot of the sidebar, with a menu to unpair it. */
export function UserMenu() {
  const { me, logout } = useAuth()
  const label = me?.device.label ?? 'This browser'

  return (
    <div className="shrink-0 p-2">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className="flex h-10 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[14px] transition-colors hover:bg-black/[0.04] aria-expanded:bg-sidebar-accent"
            />
          }
        >
          <span
            aria-hidden="true"
            className="flex size-7 shrink-0 items-center justify-center rounded-full bg-violet-100 text-xs font-semibold text-violet-700"
          >
            {initial(label)}
          </span>
          <span className="min-w-0 flex-1 truncate">{label}</span>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={6}>
          <DropdownMenuGroup>
            <DropdownMenuLabel>Agent Desk {me?.version ? `v${me.version}` : ''}</DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => navigate('/settings')}>
            <Settings />
            Settings
          </DropdownMenuItem>
          <DropdownMenuSeparator />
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
