import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { useAuth } from '@/state/auth-context'
import { useServerEvents } from '@/state/events-context'
import { useTerminals } from '@/state/terminal-context'
import { Switch } from '@/components/ui/switch'
import { SettingsGroup, SettingsRow } from './SettingsGroup'

/**
 * Personal mode on standalone desk. Lets signed-in browsers run admin actions without a fresh
 * terminal code. Only the server machine turns it on.
 */
export function TrustGroup() {
  const { me } = useAuth()
  const { hub } = useTerminals()
  const [on, setOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    // Requests through a hub are never "this machine", so a terminal's switch cannot be turned on from here.
    if (hub) return
    api
      .getSecurity()
      .then((state) => {
        setOn(state.trustPairedDevices)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load this setting.')))
  }, [hub])

  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'security' || event.type === 'hello') load()
  })

  async function toggle(next: boolean) {
    setBusy(true)
    setError(null)
    try {
      setOn((await api.setTrustPairedDevices(next)).trustPairedDevices)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not change this setting.'))
    } finally {
      setBusy(false)
    }
  }

  if (hub) return null
  const local = me?.local ?? false
  const hint = error ? (
    <span role="alert" className="text-destructive">
      {error}
    </span>
  ) : on ? (
    'Signed-in browsers can add projects, change API keys, raise permissions, and revoke sessions without a terminal code.'
  ) : local ? (
    'Remote browsers need a code from the server terminal for admin changes. Turn this on if only you use them.'
  ) : (
    'Admin changes here need a code from the server terminal. Turn this on from the server machine.'
  )

  return (
    <SettingsGroup
      title="Trust"
      footer="An unlocked remote browser gets full control while this is on. Revoke its session below right away if that happens."
    >
      <SettingsRow label="Trust signed-in browsers" hint={hint}>
        <Switch
          aria-label="Trust signed-in browsers"
          checked={on === true}
          // Turning it on is a server-machine decision; any signed-in browser may turn it off.
          disabled={busy || on === null || (!on && !local)}
          onCheckedChange={(checked) => void toggle(checked)}
        />
      </SettingsRow>
    </SettingsGroup>
  )
}
