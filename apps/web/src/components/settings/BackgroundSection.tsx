import { useCallback, useEffect, useState, type KeyboardEvent } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { useServerEvents } from '@/state/events-context'
import type { WakePolicy } from '@/types'
import { NotificationsGroup } from './NotificationsGroup'
import { SchedulesList } from './SchedulesList'
import { WebhooksGroup } from './WebhooksGroup'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

const DEFAULT_QUIET = { start: '22:00', end: '08:00' }

/**
 * Rules for chats that speak up on their own when something happens in the background. The model
 * always decides whether an event is worth saying; these rules only hold updates back or drop them.
 */
export function BackgroundSection() {
  const [policy, setPolicy] = useState<WakePolicy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone

  const load = useCallback(() => {
    api
      .getWakePolicy()
      .then((payload) => {
        setPolicy(payload.policy)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load the rules.')))
  }, [])

  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'wake-policy' || event.type === 'hello') load()
  })

  async function save(changes: Partial<WakePolicy>) {
    if (!policy) return
    setPolicy({ ...policy, ...changes })
    setSaving(true)
    setError(null)
    try {
      setPolicy((await api.saveWakePolicy(changes)).policy)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not save the change.'))
      load()
    } finally {
      setSaving(false)
    }
  }

  if (!policy) {
    return (
      <SettingsGroup>
        <SettingsRow label={error ? <span className="text-destructive">{error}</span> : 'Loading…'} />
      </SettingsGroup>
    )
  }

  const quiet = policy.quietHours

  return (
    <>
      <SettingsGroup footer="Mute a single chat from its menu in the sidebar.">
        <SettingsRow
          label="Let chats speak up"
          hint="When something happens in the background, the model decides whether it is worth telling you and says it in that chat. Off: events are recorded and dropped."
        >
          <Switch
            aria-label="Let chats speak up"
            checked={policy.enabled}
            disabled={saving}
            onCheckedChange={(checked) => void save({ enabled: checked })}
          />
        </SettingsRow>
      </SettingsGroup>

      <NotificationsGroup />

      <SettingsGroup
        title="Quiet hours"
        footer={
          <>
            Updates wait until quiet hours end, then go out together, unless they expire first. Times are in{' '}
            <span className="text-foreground/75">{policy.timeZone}</span>.
            {browserZone && browserZone !== policy.timeZone ? (
              <RowButton
                className="ml-2 h-6 px-2 text-[12px]"
                disabled={saving}
                onClick={() => void save({ timeZone: browserZone })}
              >
                Use {browserZone}
              </RowButton>
            ) : null}
          </>
        }
      >
        <SettingsRow label="Hold updates during quiet hours">
          <Switch
            aria-label="Hold updates during quiet hours"
            checked={quiet !== null}
            disabled={saving}
            onCheckedChange={(checked) => void save({ quietHours: checked ? DEFAULT_QUIET : null })}
          />
        </SettingsRow>
        {quiet ? (
          <>
            <SettingsRow label="From">
              <ClockInput
                label="Quiet hours start"
                value={quiet.start}
                onCommit={(start) => void save({ quietHours: { ...quiet, start } })}
              />
            </SettingsRow>
            <SettingsRow label="Until">
              <ClockInput
                label="Quiet hours end"
                value={quiet.end}
                onCommit={(end) => void save({ quietHours: { ...quiet, end } })}
              />
            </SettingsRow>
          </>
        ) : null}
      </SettingsGroup>

      <SchedulesList />

      <WebhooksGroup />

      <SettingsGroup
        title="Limits"
        footer="Updates over a limit wait until there is room again. Leave a field empty for no limit."
      >
        <SettingsRow label="Per chat, per hour">
          <LimitInput
            label="Updates per chat per hour"
            value={policy.maxPerChatPerHour}
            onCommit={(value) => void save({ maxPerChatPerHour: value })}
          />
        </SettingsRow>
        <SettingsRow label="All chats, per day" hint="Counted over the last 24 hours.">
          <LimitInput
            label="Updates per day across chats"
            value={policy.maxPerDay}
            onCommit={(value) => void save({ maxPerDay: value })}
          />
        </SettingsRow>
      </SettingsGroup>

      {error ? (
        <p role="alert" className="-mt-6 mb-6 px-2 text-[12px] text-destructive">
          {error}
        </p>
      ) : null}
    </>
  )
}

/** A time field that saves when it loses focus (Enter too), not on every keystroke. */
function ClockInput({ label, value, onCommit }: { label: string; value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const commit = () => {
    if (/^\d{2}:\d{2}$/.test(draft) && draft !== value) onCommit(draft)
    else setDraft(value)
  }
  return (
    <Input
      type="time"
      aria-label={label}
      value={draft}
      className="h-8 w-28 bg-card tabular-nums sm:ml-auto"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={blurOnEnter}
    />
  )
}

/** A whole number from 1, or empty for no limit. Saves when it loses focus (Enter too). */
function LimitInput({
  label,
  value,
  onCommit,
}: {
  label: string
  value: number | null
  onCommit: (value: number | null) => void
}) {
  const shown = value === null ? '' : String(value)
  const [draft, setDraft] = useState(shown)
  useEffect(() => setDraft(shown), [shown])
  const commit = () => {
    const text = draft.trim()
    const next = text === '' ? null : Number(text)
    if (next !== null && (!Number.isInteger(next) || next < 1 || next > 1000)) {
      setDraft(shown)
      return
    }
    if (next !== value) onCommit(next)
  }
  return (
    <Input
      type="number"
      inputMode="numeric"
      min={1}
      max={1000}
      step={1}
      aria-label={label}
      placeholder="No limit"
      value={draft}
      className="h-8 w-28 bg-card tabular-nums sm:ml-auto"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={blurOnEnter}
    />
  )
}

/** Enter saves by leaving the field, so the change is committed once, on blur. */
function blurOnEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== 'Enter') return
  event.preventDefault()
  event.currentTarget.blur()
}
