import { useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { AddTerminalForm } from '@/components/terminals/AddTerminalForm'
import { OnlineDot } from '@/components/terminals/TerminalSwitcher'
import { Badge } from '@/components/ui/badge'
import { formatRelative } from '@/lib/time'
import { useTerminals } from '@/state/terminal-context'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

/** On a hub: the machines that run chats. Removing one stops it until it joins again. */
export function TerminalsGroup() {
  const { hub, terminals, current, refresh } = useTerminals()
  const [adding, setAdding] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!hub) return null

  async function remove(id: string) {
    setBusy(id)
    setError(null)
    try {
      await api.removeTerminal(id)
      setConfirming(null)
      await refresh()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not remove that terminal.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <SettingsGroup
      title="Terminals"
      footer="Machines that joined this hub. Chats and their history live on each terminal; the hub only relays them."
    >
      {terminals.map((terminal) => (
        <SettingsRow
          key={terminal.id}
          label={
            <span className="flex items-center gap-2">
              <OnlineDot online={terminal.online} />
              <span className="truncate">{terminal.label}</span>
              {terminal.id === current?.id ? (
                <Badge variant="secondary" className="font-normal text-muted-foreground">
                  Showing
                </Badge>
              ) : null}
            </span>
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
          {confirming === terminal.id ? (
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
            <RowButton onClick={() => setConfirming(terminal.id)}>Remove</RowButton>
          )}
        </SettingsRow>
      ))}
      {adding ? (
        <div className="py-3">
          <AddTerminalForm autoFocus onAdded={() => setAdding(false)} />
        </div>
      ) : (
        <SettingsRow
          label="Add a terminal"
          hint="Your Mac, a dev box, or a server. It connects out to this hub; no port opens on it."
        >
          <RowButton onClick={() => setAdding(true)}>Add…</RowButton>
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
