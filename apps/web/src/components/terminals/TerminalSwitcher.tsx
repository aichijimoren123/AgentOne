import { useState } from 'react'
import { ArrowLeft, Check, ChevronsUpDown, Monitor, Plus } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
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
import { cn } from '@/lib/utils'
import { useTerminals } from '@/state/terminal-context'
import { AddTerminalForm } from './AddTerminalForm'

/** A green or gray dot for whether the hub can reach a host right now. */
export function OnlineDot({ online, className }: { online: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-block size-2 shrink-0 rounded-full', online ? 'bg-success' : 'bg-foreground/25', className)}
    />
  )
}

/**
 * On a hub: shows which host the workspace is scoped to, plus switching back to All hosts.
 * `list` is the phone session-list row: a full-width machine row instead of the compact tray button.
 */
export function TerminalSwitcher({ list = false }: { list?: boolean }) {
  const { hub, terminals, current, select } = useTerminals()
  const [adding, setAdding] = useState(false)
  if (!hub || !current) return null

  return (
    <div className={list ? 'px-2 pb-1' : 'px-2 pb-2'}>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              className={
                list
                  ? 'flex min-h-12 w-full items-center gap-3 rounded-(--radius-card) border bg-card px-3.5 text-left text-[15px] shadow-(--shadow-float) active:bg-foreground/12'
                  : cn(
                      trayVesselButton,
                      'flex h-[34px] w-full touch:h-11 items-center gap-2 px-2.5 text-left text-[15px] md:text-sm',
                    )
              }
            />
          }
        >
          {list ? (
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-shell text-foreground/70 ring-1 ring-inset ring-border">
              <Monitor className="size-4" aria-hidden="true" />
            </span>
          ) : (
            <Monitor className="size-4 shrink-0 text-foreground/60" aria-hidden="true" />
          )}
          <span className={cn('min-w-0 flex-1 truncate', list && 'font-medium')}>{current.label}</span>
          <OnlineDot online={current.online} className={list && !current.online ? 'bg-warning' : undefined} />
          <span className={list ? 'text-[13px] text-muted-foreground' : 'sr-only'}>
            {list ? (current.online ? 'Online' : 'Offline') : current.online ? 'online' : 'offline'}
          </span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={4} className="w-64">
          <DropdownMenuItem className="touch:min-h-11" onClick={() => select(null)}>
            <ArrowLeft className="size-4" aria-hidden="true" />
            All hosts
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>Hosts</DropdownMenuLabel>
            {terminals.map((terminal) => (
              <DropdownMenuItem key={terminal.id} onClick={() => select(terminal.id)} className="touch:min-h-11 py-1.5">
                <OnlineDot online={terminal.online} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{terminal.label}</span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {terminal.online ? 'Online' : 'Offline'}
                    {terminal.platform ? ` · ${terminal.platform}` : ''}
                  </span>
                </span>
                {terminal.id === current.id ? <Check className="size-4 shrink-0 text-accent-blue" /> : null}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="touch:min-h-11" onClick={() => setAdding(true)}>
            <Plus className="size-4" aria-hidden="true" />
            Add host…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>Add a host</DialogTitle>
            <DialogDescription>
              Run this one-time command on your machine to bind it to your account. Its chat history stays on it.
            </DialogDescription>
          </DialogHeader>
          <AddTerminalForm autoFocus onAdded={() => setAdding(false)} />
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Shown above the chat when the selected host cannot be reached. */
export function OfflineBanner() {
  const { hub, current } = useTerminals()
  if (!hub || !current || current.online) return null
  return (
    <div role="status" className="border-b border-warning/20 bg-warning-subtle px-4 py-2 text-[13px] text-warning">
      {current.label} is offline. Chats stay on that machine and are unavailable until it reconnects.
    </div>
  )
}
