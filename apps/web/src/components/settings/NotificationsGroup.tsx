import { Switch } from '@/components/ui/switch'
import { PUSH_KINDS, usePushSettings } from './background-data'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

/** System notifications on this device for chats that speak up while no desk tab is in front. */
export function NotificationsGroup() {
  const { state, on, events, busy, saving, error, tested, toggle, keep, test } = usePushSettings()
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
        ? PUSH_KINDS.map((item) => (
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
