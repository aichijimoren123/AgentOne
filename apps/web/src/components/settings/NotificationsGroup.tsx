import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Switch } from '@/components/ui/switch'
import { disablePush, enablePush, pushState, type PushState } from '@/lib/push'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

/** System notifications on this device for chats that speak up while no desk tab is in front. */
export function NotificationsGroup() {
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tested, setTested] = useState(false)

  const load = useCallback(() => {
    pushState()
      .then(setState)
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not read the notification setting.')))
  }, [])
  useEffect(load, [load])

  async function toggle(on: boolean) {
    setBusy(true)
    setError(null)
    setTested(false)
    try {
      if (on) await enablePush()
      else await disablePush()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not change notifications.'))
    } finally {
      setBusy(false)
      load()
    }
  }

  async function test() {
    setBusy(true)
    setError(null)
    try {
      await api.testPush()
      setTested(true)
    } catch (reason) {
      setError(errorMessage(reason, 'The test notification was not sent.'))
      load()
    } finally {
      setBusy(false)
    }
  }

  const hint =
    state?.kind === 'unsupported'
      ? state.reason
      : state?.kind === 'denied'
        ? 'Notifications are blocked for this site. Allow them in the browser’s site settings, then come back.'
        : state?.kind === 'on'
          ? `On. You get a notification when a chat speaks up and no desk tab is in front.${tested ? ' Test sent.' : ''}`
          : 'Get a system notification when a chat speaks up while the desk is in the background or closed.'

  return (
    <SettingsGroup title="Notifications">
      <SettingsRow label="This device" hint={error ? <span className="text-destructive">{error}</span> : hint}>
        <div className="flex items-center gap-2 sm:justify-end">
          {state?.kind === 'on' ? (
            <RowButton disabled={busy} onClick={() => void test()}>
              Send a test
            </RowButton>
          ) : null}
          <Switch
            aria-label="Notifications on this device"
            checked={state?.kind === 'on'}
            disabled={busy || state === null || state.kind === 'unsupported' || state.kind === 'denied'}
            onCheckedChange={(checked) => void toggle(checked)}
          />
        </div>
      </SettingsRow>
    </SettingsGroup>
  )
}
