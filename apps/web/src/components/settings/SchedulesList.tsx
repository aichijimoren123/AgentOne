import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Switch } from '@/components/ui/switch'
import { chatRoutePath, navigate } from '@/hooks/use-hash-route'
import { useNow } from '@/hooks/use-now'
import { useChat } from '@/state/chat-context'
import { useServerEvents } from '@/state/events-context'
import type { Schedule } from '@/types'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

/**
 * Reminders and check-ins across all chats. The agent sets them up when asked in a chat; here they
 * can be paused, tried, or removed.
 */
export function SchedulesList() {
  const { openSession } = useChat()
  const [schedules, setSchedules] = useState<Schedule[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [ran, setRan] = useState<string | null>(null)
  const now = useNow(30_000)

  const load = useCallback(() => {
    api
      .listSchedules()
      .then((list) => {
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

  async function act(id: string, action: () => Promise<unknown>, failure: string) {
    setBusy(id)
    setError(null)
    try {
      await action()
      load()
    } catch (reason) {
      setError(errorMessage(reason, failure))
    } finally {
      setBusy(null)
    }
  }

  function openChat(sessionId: string) {
    openSession(sessionId)
    navigate(chatRoutePath())
  }

  return (
    <SettingsGroup
      title="Schedules"
      footer="Ask the agent in a chat to remind you or check something later, like “remind me every weekday at 9 to review PRs”. When one is due the chat wakes up, and the model decides whether to say something."
    >
      {schedules === null && !error ? <SettingsRow label="Loading…" /> : null}
      {schedules?.length === 0 ? (
        <SettingsRow label={<span className="text-muted-foreground">No schedules yet.</span>} />
      ) : null}
      {schedules?.map((schedule) => (
        <SettingsRow
          key={schedule.id}
          label={<span className="break-words">{schedule.note}</span>}
          hint={
            <>
              {schedule.description}
              {schedule.urgent ? ' · goes out during quiet hours' : ''} ·{' '}
              <button
                type="button"
                className="underline decoration-border-strong underline-offset-2 hover:text-foreground"
                onClick={() => openChat(schedule.sessionId)}
              >
                {schedule.sessionTitle}
              </button>
              {schedule.command ? (
                <>
                  <br />
                  Runs{' '}
                  <code className="font-mono text-[12px] break-all text-foreground/75">
                    {schedule.command.split('\n')[0]}
                  </code>{' '}
                  and speaks up only if the result needs you
                </>
              ) : null}
              <br />
              {nextLine(schedule, now)}
              {ran === schedule.id ? ' · Sent to the chat' : ''}
            </>
          }
        >
          <div className="flex items-center gap-2 sm:justify-end">
            {confirming === schedule.id ? (
              <>
                <RowButton disabled={busy !== null} onClick={() => setConfirming(null)}>
                  Cancel
                </RowButton>
                <RowButton
                  className="border-destructive/30 text-destructive hover:bg-destructive-subtle hover:text-destructive"
                  disabled={busy !== null}
                  onClick={() =>
                    void act(
                      schedule.id,
                      async () => {
                        await api.deleteSchedule(schedule.id)
                        setConfirming(null)
                      },
                      'Could not delete the schedule.',
                    )
                  }
                >
                  Delete
                </RowButton>
              </>
            ) : (
              <>
                <RowButton
                  disabled={busy !== null || !schedule.enabled}
                  title={schedule.enabled ? 'Wake the chat with it now' : 'Resume it first'}
                  onClick={() =>
                    void act(
                      schedule.id,
                      async () => {
                        await api.runSchedule(schedule.id)
                        setRan(schedule.id)
                      },
                      'Could not run the schedule.',
                    )
                  }
                >
                  Run now
                </RowButton>
                <RowButton disabled={busy !== null} onClick={() => setConfirming(schedule.id)}>
                  Delete
                </RowButton>
                <Switch
                  aria-label={`${schedule.enabled ? 'Pause' : 'Resume'} “${schedule.note}”`}
                  checked={schedule.enabled}
                  disabled={busy !== null || finished(schedule)}
                  onCheckedChange={(checked) =>
                    void act(
                      schedule.id,
                      () => api.setScheduleEnabled(schedule.id, checked),
                      'Could not change the schedule.',
                    )
                  }
                />
              </>
            )}
          </div>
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
  )
}

/** A one-off that already fired: nothing left to resume. */
function finished(schedule: Schedule) {
  return !schedule.enabled && schedule.spec.kind === 'once' && schedule.runCount > 0
}

function nextLine(schedule: Schedule, now: number) {
  const last = schedule.lastRunAt ? ` · last ran ${formatWhen(schedule.lastRunAt, now)}` : ''
  if (!schedule.enabled || schedule.nextRunAt === null) return `${finished(schedule) ? 'Done' : 'Paused'}${last}`
  return `Next ${formatWhen(schedule.nextRunAt, now)}${last}`
}

/** "in 25 min", "today 09:00", "tomorrow 09:00", "Fri 09:00", or a date. */
function formatWhen(at: number, now: number) {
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
