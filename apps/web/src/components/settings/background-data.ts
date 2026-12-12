import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { disablePush, enablePush, pushState, type PushState } from '@/lib/push'
import { useServerEvents } from '@/state/events-context'
import type { PushKind, Schedule, WakePolicy, Webhook } from '@/types'

/*
 * What Background updates works with, shared by the desktop section and the phone pages: the wake rules,
 * this device's notifications, schedules, and webhooks.
 */

export const DEFAULT_QUIET = { start: '22:00', end: '08:00' }

/** The wake rules. A change shows at once and is put back if the server refuses it. */
export function useWakePolicy() {
  const [policy, setPolicy] = useState<WakePolicy | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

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

  return { policy, error, saving, save }
}

/**
 * The kinds a device can be told about, in the order they show. `wake` is "a chat spoke up on its own",
 * the only one the desk sent before this existed.
 */
export const PUSH_KINDS: { kind: PushKind; label: string; hint: string }[] = [
  { kind: 'finished', label: 'When a reply finishes', hint: 'Long turns, so you can come back to them.' },
  { kind: 'approval', label: 'When a tool needs approval', hint: 'The one thing a turn cannot get past alone.' },
  { kind: 'error', label: 'When a turn fails', hint: 'A provider error, a missing key, a bad folder.' },
  { kind: 'wake', label: 'When a chat speaks up on its own', hint: 'Background work and scheduled check-ins.' },
]

/** System notifications on this device: on or off, which kinds, and a test. */
export function usePushSettings() {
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
        setEvents(mine?.events ?? PUSH_KINDS.map((item) => item.kind))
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
  const blocked = state === null || state.kind === 'unsupported' || state.kind === 'denied'
  return { state, on, blocked, events, busy, saving, error, tested, toggle, keep, test }
}

/** Runs one change to an item, then reloads; `busy` names the item while it runs. Resolves true when it worked. */
function useItemActions(load: () => void, setError: (error: string | null) => void) {
  const [busy, setBusy] = useState<string | null>(null)
  async function act(id: string, action: () => Promise<unknown>, failure: string) {
    setBusy(id)
    setError(null)
    try {
      await action()
      load()
      return true
    } catch (reason) {
      setError(errorMessage(reason, failure))
      return false
    } finally {
      setBusy(null)
    }
  }
  return { busy, act }
}

/** The last lists loaded, so the page opened next (the list, one item) shows them at once while they reload. */
let lastSchedules: Schedule[] | null = null
let lastWebhooks: Webhook[] | null = null

/** Reminders and check-ins across all chats, kept in step with chat titles and deletions. */
export function useSchedules() {
  const [schedules, setSchedules] = useState<Schedule[] | null>(lastSchedules)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api
      .listSchedules()
      .then((list) => {
        lastSchedules = list
        setSchedules(list)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load schedules.')))
  }, [])

  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'schedules' || event.type === 'session-deleted' || event.type === 'hello') load()
    if (event.type === 'session')
      setSchedules(
        (list) =>
          list?.map((item) =>
            item.sessionId === event.session.id ? { ...item, sessionTitle: event.session.title } : item,
          ) ?? null,
      )
  })

  const { busy, act } = useItemActions(load, setError)
  return { schedules, error, busy, act }
}

/** A one-off that already fired: nothing left to resume. */
export function scheduleFinished(schedule: Schedule) {
  return !schedule.enabled && schedule.spec.kind === 'once' && schedule.runCount > 0
}

/** "Next today 09:00 · last ran yesterday 09:00", or Paused / Done. */
export function scheduleNextLine(schedule: Schedule, now: number) {
  const last = schedule.lastRunAt ? ` · last ran ${formatWhen(schedule.lastRunAt, now)}` : ''
  if (!schedule.enabled || schedule.nextRunAt === null)
    return `${scheduleFinished(schedule) ? 'Done' : 'Paused'}${last}`
  return `Next ${formatWhen(schedule.nextRunAt, now)}${last}`
}

/** "in 25 min", "today 09:00", "tomorrow 09:00", "Fri 09:00", or a date. */
export function formatWhen(at: number, now: number) {
  const delta = at - now
  if (delta > 0 && delta < 60 * 60_000) return `in ${Math.max(1, Math.round(delta / 60_000))} min`
  const date = new Date(at)
  const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
  const day = (offset: number) => new Date(new Date(now).setHours(0, 0, 0, 0) + offset * 86_400_000).toDateString()
  if (date.toDateString() === day(0)) return `today ${time}`
  if (date.toDateString() === day(1)) return `tomorrow ${time}`
  if (date.toDateString() === day(-1)) return `yesterday ${time}`
  if (Math.abs(delta) < 6 * 86_400_000) return `${date.toLocaleDateString([], { weekday: 'short' })} ${time}`
  return `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`
}

/** Webhooks across all chats, reloaded when they or their chats change. */
export function useWebhooks() {
  const [webhooks, setWebhooks] = useState<Webhook[] | null>(lastWebhooks)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api
      .listWebhooks()
      .then((list) => {
        lastWebhooks = list
        setWebhooks(list)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load webhooks.')))
  }, [])
  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'webhooks' || event.type === 'session-deleted' || event.type === 'hello') load()
  })

  const { busy, act } = useItemActions(load, setError)
  return { webhooks, error, busy, act, reload: load }
}

/** A webhook's full address on this desk. */
export function webhookUrl(path: string) {
  return `${window.location.origin}${path}`
}

/** A ready-to-run request for a new webhook, with its secret. */
export function webhookExample(url: string, secret: string) {
  return `curl -X POST ${url} \\\n  -H 'Authorization: Bearer ${secret}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"title":"Deploy finished","status":"ok"}'`
}
