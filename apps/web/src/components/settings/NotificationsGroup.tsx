import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Switch } from '@/components/ui/switch'
import { disablePush, enablePush, pushState, type PushState } from '@/lib/push'
import type { PushKind } from '@/types'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

/**
 * The kinds a device can be told about, in the order they show. `wake` is "a chat spoke up on its own",
 * the only one the desk sent before this existed.
 */
const KINDS: { kind: PushKind; label: string; hint: string }[] = [
  { kind: 'finished', label: 'When a reply finishes', hint: 'Long turns, so you can come back to them.' },
  { kind: 'approval', label: 'When a tool needs approval', hint: 'The one thing a turn cannot get past alone.' },
  { kind: 'error', label: 'When a turn fails', hint: 'A provider error, a missing key, a bad folder.' },
  { kind: 'wake', label: 'When a chat speaks up on its own', hint: 'Background work and scheduled check-ins.' },
]

/** System notifications on this device for chats that speak up while no desk tab is in front. */
export function NotificationsGroup() {
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tested, setTested] = useState(false)
  const [events, setEvents] = useState<PushKind[]>([])
  /** Changes as a switch flips, so the same endpoint is written in order rather than at once. */
  const [saving, setSaving] = useState(false)

  const load = useCallback(() => {
    Promise.all([pushState(), api.getPush()])
      .then(([next, push]) => {
        setState(next)
        const mine = next.kind === 'on' ? push.subscriptions.find((item) => item.endpoint === next.endpoint) : null
        // Nothing stored means every kind: show them all on.
        setEvents(mine?.events ?? KINDS.map((item) => item.kind))
      })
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

  async function keep(kind: PushKind, on: boolean) {
    if (state?.kind !== 'on' || saving) return
    const next = on ? [...new Set([...events, kind])] : events.filter((item) => item !== kind)
    setEvents(next)
    setSaving(true)
    setError(null)
    try {
      await api.setPushEvents(state.endpoint, next)
    } catch (reason) {
      // The server refused: put the switch back where it was.
      load()
      setError(errorMessage(reason, 'Could not change what this device is told.'))
    } finally {
      setSaving(false)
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

  const on = state?.kind === 'on'
  const hint =
    state?.kind === 'unsupported'
      ? state.reason
      : state?.kind === 'denied'
        ? 'Notifications are blocked for this site. Allow them in the browser’s site settings, then come back.'
        : on
          ? `On. You get a notification when a chat speaks up and no desk tab is in front.${tested ? ' Test sent.' : ''}`
          : 'Get a system notification when a chat speaks up while the desk is in the background or closed.'

  return (
    <SettingsGroup title="Notifications">
      <SettingsRow label="This device" hint={error ? <span className="text-destructive">{error}</span> : hint}>
        <div className="flex items-center gap-2 sm:justify-end">
          {on ? (
            <RowButton disabled={busy} onClick={() => void test()}>
              Send a test
            </RowButton>
          ) : null}
          <Switch
            aria-label="Notifications on this device"
            checked={on}
            disabled={busy || state === null || state.kind === 'unsupported' || state.kind === 'denied'}
            onCheckedChange={(checked) => void toggle(checked)}
          />
        </div>
      </SettingsRow>
      {on
        ? KINDS.map((item) => (
            <SettingsRow key={item.kind} label={item.label} hint={item.hint}>
              <div className="flex sm:justify-end">
                <Switch
                  aria-label={item.label}
                  checked={events.includes(item.kind)}
                  disabled={saving}
                  onCheckedChange={(checked) => void keep(item.kind, checked)}
                />
              </div>
            </SettingsRow>
          ))
        : null}
    </SettingsGroup>
  )
}
