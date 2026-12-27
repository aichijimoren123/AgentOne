import { useContext, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { AddTerminalForm } from '@/components/terminals/AddTerminalForm'
import { OnlineDot } from '@/components/terminals/TerminalSwitcher'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { formatRelative } from '@/lib/time'
import { useTerminals } from '@/state/terminal-context'
import type { Terminal } from '@/types'
import { PhoneSheetNavContext } from './phone-sheet-nav'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

/** On a hub: the host machines bound to this account. */
export function TerminalsGroup() {
  const { hub, terminals, current, select, refresh } = useTerminals()
  // On a phone Settings is a sheet over the page: it goes first, then the device under it is swapped.
  const sheet = useContext(PhoneSheetNavContext)
  const open = (id: string) => (sheet ? sheet.leave(() => select(id)) : select(id))
  const [adding, setAdding] = useState(false)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [renameLabel, setRenameLabel] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!hub) return null

  async function saveRename(terminal: Terminal) {
    const trimmed = renameLabel.trim()
    if (!trimmed) {
      setRenamingId(null)
      return
    }
    setBusy(terminal.id)
    setError(null)
    try {
      await api.renameTerminal(terminal.id, trimmed)
      setRenamingId(null)
      await refresh()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not rename that host.'))
    } finally {
      setBusy(null)
    }
  }

  async function remove(id: string) {
    setBusy(id)
    setError(null)
    try {
      await api.removeTerminal(id)
      setConfirming(null)
      await refresh()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not remove that host.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <SettingsGroup
      title="Hosts"
      footer="Machines bound to your account. Chats and their history live on each host; the hub only relays them."
    >
      {terminals.map((terminal) => (
        <SettingsRow
          key={terminal.id}
          label={
            renamingId === terminal.id ? (
              <div className="flex items-center gap-2">
                <Input
                  value={renameLabel}
                  aria-label="Host name"
                  className="h-8 max-w-xs"
                  autoFocus
                  onChange={(e) => setRenameLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void saveRename(terminal)
                    if (e.key === 'Escape') setRenamingId(null)
                  }}
                />
              </div>
            ) : (
              <span className="flex items-center gap-2">
                <OnlineDot online={terminal.online} />
                <span className="truncate">{terminal.label}</span>
                {terminal.id === current?.id ? (
                  <Badge variant="secondary" className="font-normal text-muted-foreground">
                    Showing
                  </Badge>
                ) : null}
              </span>
            )
          }
          hint={[
            terminal.online
              ? 'Online'
              : terminal.lastSeenAt
                ? `Last seen ${formatRelative(terminal.lastSeenAt)}`
                : 'Never connected',
            terminal.platform,
            terminal.version ? `v${terminal.version}` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        >
          {renamingId === terminal.id ? (
            <div className="flex gap-2 sm:justify-end">
              <RowButton disabled={busy !== null} onClick={() => setRenamingId(null)}>
                Cancel
              </RowButton>
              <RowButton disabled={busy !== null} onClick={() => void saveRename(terminal)}>
                {busy === terminal.id ? 'Saving…' : 'Save'}
              </RowButton>
            </div>
          ) : confirming === terminal.id ? (
            <div className="flex gap-2 sm:justify-end">
              <RowButton disabled={busy !== null} onClick={() => setConfirming(null)}>
                Cancel
              </RowButton>
              <RowButton
                className="border-destructive/30 text-destructive hover:bg-destructive-subtle hover:text-destructive"
                disabled={busy !== null}
                onClick={() => void remove(terminal.id)}
              >
                {busy === terminal.id ? 'Removing…' : 'Remove'}
              </RowButton>
            </div>
          ) : (
            <div className="flex flex-wrap gap-2 sm:justify-end">
              {terminal.online && terminal.id !== current?.id ? (
                <RowButton onClick={() => open(terminal.id)}>Open</RowButton>
              ) : null}
              <RowButton
                onClick={() => {
                  setConfirming(null)
                  setRenamingId(terminal.id)
                  setRenameLabel(terminal.label)
                }}
              >
                Rename
              </RowButton>
              <RowButton
                onClick={() => {
                  setRenamingId(null)
                  setConfirming(terminal.id)
                }}
              >
                Remove
              </RowButton>
            </div>
          )}
        </SettingsRow>
      ))}
      {adding ? (
        <div className="py-3">
          <AddTerminalForm autoFocus onAdded={() => setAdding(false)} />
        </div>
      ) : (
        <SettingsRow
          label="Add a host"
          hint="Generate a one-time bind command for your Mac, dev box, or server. It connects out to this hub."
        >
          <RowButton onClick={() => setAdding(true)}>Add host…</RowButton>
        </SettingsRow>
      )}
      {error ? (
        <SettingsRow
          label={
            <span role="alert" className="text-destructive">
              {error}
            </span>
          }
        />
      ) : null}
    </SettingsGroup>
  )
}
