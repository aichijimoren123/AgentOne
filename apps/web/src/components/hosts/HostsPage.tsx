import { useState } from 'react'
import { ChevronRight, LogOut, Monitor, MoreHorizontal, Pencil, Plus, ServerOff, Settings, Trash2 } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Logo } from '@/components/brand/Logo'
import { trayVesselButton } from '@/components/common/tray'
import { AddTerminalForm } from '@/components/terminals/AddTerminalForm'
import { OnlineDot } from '@/components/terminals/TerminalSwitcher'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { navigate } from '@/hooks/use-hash-route'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useNow } from '@/hooks/use-now'
import { formatRelative } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useAuth } from '@/state/auth-context'
import { useTerminals } from '@/state/terminal-context'
import type { Terminal } from '@/types'

/** Icon tile on a phone host row. */
const phoneMachineIcon =
  'flex size-9 shrink-0 items-center justify-center rounded-lg bg-shell text-foreground/70 ring-1 ring-inset ring-border'

/**
 * Default logged-in landing page on a hub: shows bound hosts with online/offline status and last
 * seen/heartbeat time, plus an empty state with add-host guidance.
 */
export function HostsPage() {
  const { me, logout } = useAuth()
  const { terminals, requestedId, select, refresh } = useTerminals()
  const isPhone = useMediaQuery('(max-width: 767px)')
  const now = useNow(30_000)
  const [adding, setAdding] = useState(false)
  const [renaming, setRenaming] = useState<Terminal | null>(null)
  const [draftName, setDraftName] = useState('')
  const [removing, setRemoving] = useState<Terminal | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const missingRequested = Boolean(requestedId && !terminals.some((item) => item.id === requestedId))
  const email = me?.user.email ?? 'Account'

  async function saveRename() {
    if (!renaming || busy) return
    const trimmed = draftName.trim()
    if (!trimmed) return
    setBusy(true)
    setError(null)
    try {
      await api.renameTerminal(renaming.id, trimmed)
      await refresh()
      setRenaming(null)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not rename host.'))
    } finally {
      setBusy(false)
    }
  }

  async function confirmRemove() {
    if (!removing || busy) return
    setBusy(true)
    setError(null)
    try {
      await api.removeTerminal(removing.id)
      await refresh()
      setRemoving(null)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not remove host.'))
    } finally {
      setBusy(false)
    }
  }

  const dialogs = (
    <HostDialogs
      email={email}
      adding={adding}
      renaming={renaming}
      removing={removing}
      draftName={draftName}
      busy={busy}
      onAddingChange={setAdding}
      onRenamingChange={setRenaming}
      onRemovingChange={setRemoving}
      onDraftNameChange={setDraftName}
      onSaveRename={() => void saveRename()}
      onConfirmRemove={() => void confirmRemove()}
    />
  )

  if (isPhone) {
    return (
      <div data-hosts-layout="phone" className="flex h-dvh flex-col overflow-hidden bg-shell">
        <header className="flex min-h-14 shrink-0 items-center justify-between gap-2 px-4 pt-[env(safe-area-inset-top,0px)]">
          <div className="flex min-w-0 items-center gap-2.5">
            <Logo className="size-6 shrink-0" />
            <span className="truncate text-sm font-semibold tracking-tight text-foreground">Agent Desk</span>
          </div>
          <AccountMenu email={email} logout={logout} />
        </header>

        <main
          style={{ viewTransitionName: 'vessel' }}
          className="min-h-0 flex-1 overflow-y-auto pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]"
        >
          <div className="px-4 pt-4">
            {missingRequested ? (
              <div className="mb-4 flex items-center justify-between gap-3 rounded-(--radius-card) border border-warning/25 bg-warning-subtle px-4 py-3 text-[15px] text-warning">
                <span className="flex items-center gap-2">
                  <ServerOff className="size-4 shrink-0" aria-hidden="true" />
                  That host is no longer on this account.
                </span>
                <Button type="button" variant="outline" className="h-11 shrink-0 bg-card" onClick={() => select(null)}>
                  Dismiss
                </Button>
              </div>
            ) : null}

            {error ? (
              <p role="alert" className="mb-3 px-1 text-[15px] text-destructive">
                {error}
              </p>
            ) : null}

            <section aria-labelledby="phone-hosts-heading">
              <div className="flex items-center justify-between gap-3 px-1 pb-2">
                <h1 id="phone-hosts-heading" className="text-[13px] font-medium text-muted-foreground">
                  Hosts
                </h1>
                {terminals.length > 0 ? (
                  <span className="text-[12px] text-muted-foreground tabular-nums">
                    {terminals.filter((item) => item.online).length} online · {terminals.length} total
                  </span>
                ) : null}
              </div>

              {terminals.length === 0 ? (
                <p className="px-1 pb-3 text-[15px] leading-relaxed text-muted-foreground">
                  The agent runs on your computer. Pair one with{' '}
                  <code className="font-mono text-[13px] text-foreground">terminal join --code</code>.
                </p>
              ) : null}

              <ul className="divide-y divide-border overflow-hidden rounded-(--radius-card) border bg-card shadow-(--shadow-float)">
                {terminals.map((terminal) => (
                  <li key={terminal.id}>
                    <div className="flex items-stretch">
                      <button
                        type="button"
                        onClick={() => select(terminal.id)}
                        className="flex min-h-14 min-w-0 flex-1 items-center gap-3 py-2 pr-1 pl-3.5 text-left active:bg-foreground/12"
                      >
                        <span className={phoneMachineIcon}>
                          <Monitor className="size-4" aria-hidden="true" />
                        </span>
                        <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-foreground">
                          {terminal.label}
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-muted-foreground">
                          <OnlineDot
                            online={terminal.online}
                            className={terminal.online ? 'size-2.5' : 'size-2.5 bg-warning'}
                          />
                          {terminal.online ? <span className="sr-only">Online</span> : <span>Offline</span>}
                        </span>
                        {terminal.online ? (
                          <span className="inline-flex h-8 shrink-0 items-center rounded-full bg-primary px-3 text-[13px] font-medium text-primary-foreground">
                            Open
                          </span>
                        ) : (
                          <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                        )}
                      </button>
                      <HostActions
                        terminal={terminal}
                        className="flex w-11 shrink-0 items-center justify-center text-muted-foreground active:bg-foreground/12 active:text-foreground"
                        onRename={() => {
                          setRenaming(terminal)
                          setDraftName(terminal.label)
                          setError(null)
                        }}
                        onRemove={() => {
                          setRemoving(terminal)
                          setError(null)
                        }}
                      />
                    </div>
                  </li>
                ))}
                <li>
                  <button
                    type="button"
                    onClick={() => setAdding(true)}
                    className="flex min-h-14 w-full items-center gap-3 px-3.5 py-2 text-left active:bg-foreground/12"
                  >
                    <span className={phoneMachineIcon}>
                      <Plus className="size-4" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-foreground">
                      Pair a machine
                    </span>
                    <span
                      aria-hidden="true"
                      className="inline-flex h-8 shrink-0 items-center rounded-full bg-primary px-3 text-[13px] font-medium text-primary-foreground"
                    >
                      Pair
                    </span>
                  </button>
                </li>
              </ul>
            </section>
          </div>
        </main>
        {dialogs}
      </div>
    )
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-shell">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 px-4 md:px-6">
        <div className="flex items-center gap-2.5">
          <Logo className="size-6" />
          <span className="text-sm font-semibold tracking-tight text-foreground">Agent Desk</span>
        </div>

        <div className="flex items-center gap-2">
          <Button type="button" size="sm" onClick={() => setAdding(true)} className="h-8 gap-1.5 rounded-full px-3.5">
            <Plus className="size-3.5" aria-hidden="true" />
            Add host
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <button
                  type="button"
                  className={cn(trayVesselButton, 'flex h-8 max-w-[220px] items-center gap-2 px-2.5 text-sm')}
                />
              }
            >
              <span
                aria-hidden="true"
                className="flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-blue-subtle text-[11px] font-semibold text-accent-blue ring-1 ring-inset ring-accent-blue/15"
              >
                {initial(email)}
              </span>
              <span className="hidden min-w-0 truncate sm:inline">{email}</span>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" sideOffset={6} className="w-56">
              <DropdownMenuGroup>
                <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{email}</DropdownMenuLabel>
              </DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => navigate('/settings')}>
                <Settings />
                Settings
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={() => void logout()}>
                <LogOut />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <main
        style={{ viewTransitionName: 'vessel' }}
        className="min-h-0 flex-1 overflow-y-auto bg-background md:mx-2 md:mb-2 md:rounded-(--radius-surface) md:border md:border-border"
      >
        <div className="mx-auto w-full max-w-[760px] px-4 pt-8 pb-16 sm:px-6 md:pt-14">
          <div className="flex flex-wrap items-end justify-between gap-4 px-1">
            <div>
              <h1 className="text-xl font-semibold tracking-[-0.01em] font-stretch-normal">Hosts</h1>
              <p className="mt-1 text-[13px] text-muted-foreground">
                Machines bound to your account. Chats, files, and models stay on each host.
              </p>
            </div>
            {terminals.length > 0 ? (
              <span className="text-[12px] text-muted-foreground tabular-nums">
                {terminals.filter((t) => t.online).length} online · {terminals.length} total
              </span>
            ) : null}
          </div>

          {missingRequested ? (
            <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-warning/25 bg-warning-subtle px-4 py-3 text-[13px] text-warning">
              <span className="flex items-center gap-2">
                <ServerOff className="size-4 shrink-0" aria-hidden="true" />
                That host is no longer on this account.
              </span>
              <Button type="button" variant="outline" size="sm" className="h-7" onClick={() => select(null)}>
                Dismiss
              </Button>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="mt-4 px-1 text-[13px] text-destructive">
              {error}
            </p>
          ) : null}

          {terminals.length === 0 ? (
            <div className="mt-6 rounded-2xl border bg-card p-6 shadow-[0_1px_2px_rgb(0_0_0/0.04)] sm:p-8">
              <div className="flex size-10 items-center justify-center rounded-xl bg-shell text-foreground/70 ring-1 ring-inset ring-border">
                <Monitor className="size-5" aria-hidden="true" />
              </div>
              <h2 className="mt-4 text-base font-semibold tracking-tight">No hosts bound yet</h2>
              <p className="mt-1.5 max-w-[52ch] text-[13.5px] leading-relaxed text-muted-foreground">
                Add your Mac, dev box, or Linux server. This hub generates a one-time{' '}
                <code className="font-mono text-[12.5px] text-foreground">--code</code> command so the machine saves its
                own credential and reconnects automatically.
              </p>
              <div className="mt-5 flex flex-wrap items-center gap-2.5">
                <Button type="button" onClick={() => setAdding(true)} className="gap-1.5">
                  <Plus className="size-4" aria-hidden="true" />
                  Add your first host
                </Button>
                <Button type="button" variant="outline" onClick={() => navigate('/settings/account')}>
                  Account settings
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-6 divide-y divide-border overflow-hidden rounded-2xl border bg-card">
              {terminals.map((terminal) => {
                const statusText = terminal.online
                  ? terminal.lastSeenAt
                    ? `Heartbeat ${formatRelative(terminal.lastSeenAt, now)}`
                    : 'Connected'
                  : terminal.lastSeenAt
                    ? `Last seen ${formatRelative(terminal.lastSeenAt, now)}`
                    : 'Never connected'
                const meta = [statusText, terminal.platform, terminal.version ? `v${terminal.version}` : '']
                  .filter(Boolean)
                  .join(' · ')

                return (
                  <div
                    key={terminal.id}
                    className="flex items-center gap-2 pr-2 transition-colors hover:bg-surface-hover/50"
                  >
                    <button
                      type="button"
                      onClick={() => select(terminal.id)}
                      className="flex min-w-0 flex-1 items-center gap-3.5 px-4 py-3.5 text-left sm:px-5"
                    >
                      <OnlineDot online={terminal.online} className="size-2.5" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-[14.5px] font-medium text-foreground">{terminal.label}</span>
                          <Badge
                            variant={terminal.online ? 'secondary' : 'outline'}
                            className={cn(
                              'h-5 px-2 text-[11px] font-normal',
                              terminal.online ? 'bg-success/10 text-success' : 'text-muted-foreground',
                            )}
                          >
                            {terminal.online ? 'Online' : 'Offline'}
                          </Badge>
                        </div>
                        <p className="mt-0.5 truncate text-[12.5px] text-muted-foreground tabular-nums">{meta}</p>
                      </div>
                      <span className="hidden text-[12.5px] text-muted-foreground sm:inline">
                        {terminal.online ? 'Open' : 'Unavailable'}
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden="true" />
                    </button>

                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <button
                            type="button"
                            aria-label={`Actions for ${terminal.label}`}
                            className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-active hover:text-foreground"
                          />
                        }
                      >
                        <MoreHorizontal className="size-4" aria-hidden="true" />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" sideOffset={4}>
                        <DropdownMenuItem
                          onClick={() => {
                            setRenaming(terminal)
                            setDraftName(terminal.label)
                            setError(null)
                          }}
                        >
                          <Pencil />
                          Rename
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          variant="destructive"
                          onClick={() => {
                            setRemoving(terminal)
                            setError(null)
                          }}
                        >
                          <Trash2 />
                          Remove host
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </main>

      {dialogs}
    </div>
  )
}

function AccountMenu({ email, logout }: { email: string; logout: () => Promise<void> | void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={email}
            className="flex size-11 items-center justify-center rounded-full active:bg-foreground/12"
          />
        }
      >
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-blue-subtle text-xs font-semibold text-accent-blue ring-1 ring-inset ring-accent-blue/15"
        >
          {initial(email)}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate font-normal text-muted-foreground">{email}</DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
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
  )
}

function HostActions({
  terminal,
  className,
  onRename,
  onRemove,
}: {
  terminal: Terminal
  className: string
  onRename: () => void
  onRemove: () => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<button type="button" aria-label={`Actions for ${terminal.label}`} className={className} />}
      >
        <MoreHorizontal className="size-4" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={4}>
        <DropdownMenuItem className="touch:min-h-11" onClick={onRename}>
          <Pencil />
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem className="touch:min-h-11" variant="destructive" onClick={onRemove}>
          <Trash2 />
          Remove host
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function HostDialogs({
  email,
  adding,
  renaming,
  removing,
  draftName,
  busy,
  onAddingChange,
  onRenamingChange,
  onRemovingChange,
  onDraftNameChange,
  onSaveRename,
  onConfirmRemove,
}: {
  email: string
  adding: boolean
  renaming: Terminal | null
  removing: Terminal | null
  draftName: string
  busy: boolean
  onAddingChange: (open: boolean) => void
  onRenamingChange: (terminal: Terminal | null) => void
  onRemovingChange: (terminal: Terminal | null) => void
  onDraftNameChange: (value: string) => void
  onSaveRename: () => void
  onConfirmRemove: () => void
}) {
  return (
    <>
      <Dialog open={adding} onOpenChange={onAddingChange}>
        <DialogContent className="sm:max-w-[500px]">
          <DialogHeader>
            <DialogTitle>Add a host</DialogTitle>
            <DialogDescription>
              Run this one-time command on your machine to bind it to {email}. Its chat history stays on that host.
            </DialogDescription>
          </DialogHeader>
          <AddTerminalForm autoFocus onAdded={() => onAddingChange(false)} />
        </DialogContent>
      </Dialog>

      <Dialog open={renaming !== null} onOpenChange={(open) => !open && onRenamingChange(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename host</DialogTitle>
            <DialogDescription>Give this machine a friendly label in your host list.</DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(event) => {
              event.preventDefault()
              onSaveRename()
            }}
            className="grid gap-4"
          >
            <div className="grid gap-1.5">
              <Label htmlFor="rename-host-input">Host name</Label>
              <Input
                id="rename-host-input"
                autoFocus
                value={draftName}
                onChange={(event) => onDraftNameChange(event.target.value)}
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={() => onRenamingChange(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !draftName.trim()}>
                {busy ? 'Saving…' : 'Save'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={removing !== null} onOpenChange={(open) => !open && onRemovingChange(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove “{removing?.label}”?</DialogTitle>
            <DialogDescription>
              This disconnects the host and revokes its saved credential. Chats on that machine are not deleted; you can
              rebind it anytime with a new bind code.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => onRemovingChange(null)}>
              Cancel
            </Button>
            <Button type="button" variant="destructive" disabled={busy} onClick={onConfirmRemove}>
              {busy ? 'Removing…' : 'Remove host'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

function initial(label: string) {
  return Array.from(label.trim())[0]?.toUpperCase() ?? '?'
}
