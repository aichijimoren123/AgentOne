import { LogOut, Monitor, Settings } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { trayVesselButton } from '@/components/common/tray'
import { navigate } from '@/hooks/use-hash-route'
import { cn } from '@/lib/utils'
import { useAuth } from '@/state/auth-context'
import { useTerminals } from '@/state/terminal-context'

/** The signed-in user at the foot of the sidebar, with navigation to Hosts, Settings, and Sign out. */
export function UserMenu({ compact = false }: { compact?: boolean }) {
  const { me, logout } = useAuth()
  const { hub, current, select } = useTerminals()
  const email = me?.user.email ?? 'Account'

  return (
    <div className={compact ? 'shrink-0' : 'shrink-0 p-2'} style={{ viewTransitionName: 'user-menu' }}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label={compact ? email : undefined}
              className={
                compact
                  ? 'flex size-11 items-center justify-center rounded-full active:bg-foreground/12'
                  : cn(
                      trayVesselButton,
                      'flex h-10 w-full touch:h-11 items-center gap-2.5 px-2 text-left text-[15px] md:text-sm',
                    )
              }
            />
          }
        >
          <span
            aria-hidden="true"
            className={cn(
              'flex shrink-0 items-center justify-center rounded-full bg-accent-blue-subtle font-semibold text-accent-blue ring-1 ring-inset ring-accent-blue/15',
              compact ? 'size-8 text-xs' : 'size-7 text-xs',
            )}
          >
            {initial(email)}
          </span>
          {compact ? null : <span className="min-w-0 flex-1 truncate">{email}</span>}
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" sideOffset={6} className="w-56">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="truncate font-normal text-muted-foreground">
              {email} · v{me?.version ?? ''}
            </DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          {hub && current ? (
            <DropdownMenuItem className="touch:min-h-11" onClick={() => select(null)}>
              <Monitor />
              All hosts
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem className="touch:min-h-11" onClick={() => navigate('/settings')}>
            <Settings />
            Settings
          </DropdownMenuItem>
          <DropdownMenuItem className="touch:min-h-11" variant="destructive" onClick={() => void logout()}>
            <LogOut />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function initial(label: string) {
  return Array.from(label.trim())[0]?.toUpperCase() ?? '?'
}
