import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { formatRelative } from '@/lib/time'
import { useAuth } from '@/state/auth-context'
import { useServerEvents } from '@/state/events-context'
import type { DeviceListItem } from '@/types'
import { Badge } from '@/components/ui/badge'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'
import { TerminalsGroup } from './TerminalsGroup'
import { TrustGroup } from './TrustGroup'

/** Paired browsers. Revoking one signs it out at once and closes its live connections. */
export function DevicesSection() {
  const { logout } = useAuth()
  const [devices, setDevices] = useState<DeviceListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    api
      .listDevices()
      .then((list) => {
        setDevices(list)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load devices.')))
  }, [])

  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'devices' || event.type === 'hello') load()
  })

  async function revoke(device: DeviceListItem) {
    setBusy(device.id)
    setError(null)
    try {
      if (device.current) {
        await logout()
        return
      }
      await api.revokeDevice(device.id)
      setConfirming(null)
      load()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not revoke that device.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <TerminalsGroup />
      <TrustGroup />
      <SettingsGroup
        title="Paired devices"
        footer="Each browser that entered a pairing code. Pair another one with the code printed when the server starts. Revoking signs it out at once."
      >
        {devices === null && !error ? <SettingsRow label="Loading…" /> : null}
        {devices?.map((device) => (
          <SettingsRow
            key={device.id}
            label={
              <span className="flex items-center gap-2">
                <span className="truncate">{device.label}</span>
                {device.current ? (
                  <Badge variant="secondary" className="font-normal text-muted-foreground">
                    This browser
                  </Badge>
                ) : null}
              </span>
            }
            hint={`Paired ${formatRelative(device.pairedAt)}${
              device.lastSeenAt ? ` · last seen ${formatRelative(device.lastSeenAt)}` : ''
            }`}
          >
            {confirming === device.id ? (
              <div className="flex gap-2 sm:justify-end">
                <RowButton disabled={busy !== null} onClick={() => setConfirming(null)}>
                  Cancel
                </RowButton>
                <RowButton
                  className="border-destructive/30 text-destructive hover:bg-destructive-subtle hover:text-destructive"
                  disabled={busy !== null}
                  onClick={() => void revoke(device)}
                >
                  {busy === device.id ? 'Working…' : device.current ? 'Unpair' : 'Revoke'}
                </RowButton>
              </div>
            ) : (
              <RowButton onClick={() => setConfirming(device.id)}>{device.current ? 'Unpair' : 'Revoke'}</RowButton>
            )}
          </SettingsRow>
        ))}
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
    </>
  )
}
