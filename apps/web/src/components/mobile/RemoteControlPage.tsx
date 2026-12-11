import { useState } from 'react'
import { ChevronRight, Monitor, RefreshCw, ServerOff } from 'lucide-react'
import { AddTerminalForm } from '@/components/terminals/AddTerminalForm'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useAuth } from '@/state/auth-context'
import { useTerminals } from '@/state/terminal-context'
import type { Terminal } from '@/types'
import { PhoneSettingsSheet } from '@/components/settings/PhoneSettings'
import { PhoneToolbar } from './PhoneToolbar'

/**
 * Phone landing page after sign-in: the host list. Opening a host pushes its workspaces page.
 * Pair sits on the first host row and opens the existing bind dialog. An empty list keeps one
 * pair row so there is still a way to add a machine.
 */
export function RemoteControlPage() {
  const { me } = useAuth()
  const { terminals, requestedId, select, refresh } = useTerminals()
  const [pairing, setPairing] = useState(false)
  const email = me?.user.email ?? 'your account'
  const missingRequested = Boolean(requestedId && !terminals.some((item) => item.id === requestedId))

  return (
    <div
      data-hosts-layout="phone"
      style={{ viewTransitionName: 'phone-page' }}
      className="flex h-dvh flex-col overflow-hidden bg-grouped"
    >
      <PhoneToolbar />
      <main className="min-h-0 flex-1 overflow-y-auto pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]">
        {missingRequested ? (
          <div className="mx-4 mb-2 flex items-center gap-2 rounded-xl bg-warning-subtle px-3 py-3 text-subhead">
            <ServerOff className="size-4 shrink-0 text-warning" aria-hidden="true" />
            <span className="text-warning-strong">That host is no longer on this account.</span>
          </div>
        ) : null}

        <div className="flex items-center pr-[22px] pl-5 pt-[22px] pb-2">
          <h1 className="text-subhead font-normal text-muted-foreground">Remote Control</h1>
          <button
            type="button"
            aria-label="Refresh"
            onClick={() => void refresh()}
            className="relative ml-auto flex size-[18px] items-center justify-center text-muted-foreground before:absolute before:-inset-[13px] before:content-[''] transition-colors active:text-foreground active:duration-0"
          >
            <RefreshCw className="size-[18px]" aria-hidden="true" strokeWidth={1.75} />
          </button>
        </div>

        <ul>
          {terminals.map((terminal, index) => (
            <HostRow
              key={terminal.id}
              terminal={terminal}
              pair={index === 0}
              onOpen={() => select(terminal.id)}
              onPair={() => setPairing(true)}
            />
          ))}
          {terminals.length === 0 ? (
            <li>
              <div className="flex h-[54px] items-center gap-3 pr-4 pl-5">
                <Monitor className="size-[22px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
                <span className="min-w-0 flex-1 truncate text-body text-muted-foreground">Pair a machine</span>
                <PairPill onClick={() => setPairing(true)} />
              </div>
            </li>
          ) : null}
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
      <PhoneSettingsSheet />
    </div>
  )
}

function HostRow({
  terminal,
  pair,
  onOpen,
  onPair,
}: {
  terminal: Terminal
  /** The first row carries Pair instead of a chevron. */
  pair: boolean
  onOpen: () => void
  onPair: () => void
}) {
  const offline = !terminal.online
  return (
    <li>
      <div className="flex h-[54px] items-center pr-4 pl-5">
        <button
          type="button"
          onClick={onOpen}
          className="flex h-full min-w-0 flex-1 items-center gap-3 text-left transition-colors active:bg-foreground/12 active:duration-0"
        >
          <Monitor className="size-[22px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
          <span className="min-w-0 flex-1 truncate text-body font-normal text-foreground">{terminal.label}</span>
          {offline ? <OfflineMark chevron={!pair} /> : null}
        </button>
        {pair ? <PairPill onClick={onPair} /> : null}
      </div>
      <div className="mr-5 ml-[54px] h-px bg-border-subtle" />
    </li>
  )
}

function OfflineMark({ chevron }: { chevron: boolean }) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-subhead font-normal text-muted-foreground">
      <span aria-hidden="true" className="size-2 rounded-full bg-status-offline" />
      Offline
      {chevron ? <ChevronRight className="size-[18px] text-faint" aria-hidden="true" strokeWidth={1.75} /> : null}
    </span>
  )
}

function PairPill({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="ml-2 shrink-0 rounded-full bg-control-fill px-3.5 py-1.5 text-subhead font-medium text-foreground transition-colors active:bg-foreground/12 active:duration-0"
    >
      Pair
    </button>
  )
}
