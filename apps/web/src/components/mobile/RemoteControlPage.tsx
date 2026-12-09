import { useState } from 'react'
import { ChevronRight, Monitor, RefreshCw, ServerOff } from 'lucide-react'
import { AddTerminalForm } from '@/components/terminals/AddTerminalForm'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/state/auth-context'
import { useTerminals } from '@/state/terminal-context'
import { PhoneToolbar } from './PhoneToolbar'

/**
 * Phone landing page after sign-in: the host list. Opening a host pushes the projects page.
 * Pair uses the existing bind dialog. There is no list of discovered-but-unpaired machines.
 */
export function RemoteControlPage() {
  const { me } = useAuth()
  const { terminals, requestedId, select, refresh } = useTerminals()
  const [pairing, setPairing] = useState(false)
  const email = me?.user.email ?? 'your account'
  const missingRequested = Boolean(requestedId && !terminals.some((item) => item.id === requestedId))

  return (
    <div data-hosts-layout="phone" className="flex h-dvh flex-col overflow-hidden bg-shell">
      <PhoneToolbar />
      <main
        style={{ viewTransitionName: 'vessel' }}
        className="min-h-0 flex-1 overflow-y-auto pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]"
      >
        {missingRequested ? (
          <div className="mx-4 mb-2 flex items-center gap-2 rounded-xl bg-warning-subtle px-3 py-3 text-[15px]">
            <ServerOff className="size-4 shrink-0 text-warning" aria-hidden="true" />
            <span className="text-warning-strong">That host is no longer on this account.</span>
          </div>
        ) : null}

        <div className="flex items-center justify-between px-4 pt-3 pb-1">
          <h1 className="text-[17px] font-medium text-muted-foreground">Remote Control</h1>
          <button
            type="button"
            aria-label="Refresh"
            onClick={() => void refresh()}
            className="flex size-11 items-center justify-center text-muted-foreground active:text-foreground"
          >
            <RefreshCw className="size-4" aria-hidden="true" />
          </button>
        </div>

        <ul>
          {terminals.map((terminal) => (
            <li key={terminal.id}>
              <button
                type="button"
                onClick={() => select(terminal.id)}
                className="flex w-full items-center gap-3 px-4 text-left active:bg-foreground/6"
              >
                <Monitor className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="flex min-h-14 min-w-0 flex-1 items-center gap-2 border-b border-border-subtle">
                  <span className="min-w-0 flex-1 truncate text-[17px] text-foreground">{terminal.label}</span>
                  {terminal.online ? (
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                  ) : (
                    <span className="flex shrink-0 items-center gap-1.5 text-[15px] text-muted-foreground">
                      <span aria-hidden="true" className="size-2 rounded-full bg-[#ff5a7a]" />
                      Offline
                      <ChevronRight className="size-4 text-muted-foreground/70" aria-hidden="true" />
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
          <li>
            <div className="flex w-full items-center gap-3 px-4">
              <Monitor className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="flex min-h-14 min-w-0 flex-1 items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[17px] text-muted-foreground">Pair a machine</span>
                <button
                  type="button"
                  onClick={() => setPairing(true)}
                  className="rounded-full bg-[#ececef] px-3.5 py-1.5 text-[15px] text-[#3f3f46] active:bg-[#e0e0e4]"
                >
                  Pair
                </button>
              </span>
            </div>
          </li>
        </ul>
      </main>

      <Dialog open={pairing} onOpenChange={setPairing}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>Pair a machine</DialogTitle>
            <DialogDescription>
              Run this one-time command on the computer to bind it to {email}. Its chats stay on that machine.
            </DialogDescription>
          </DialogHeader>
          <AddTerminalForm
            autoFocus
            onAdded={(terminal) => {
              setPairing(false)
              select(terminal.id)
            }}
          />
        </DialogContent>
      </Dialog>
    </div>
  )
}
