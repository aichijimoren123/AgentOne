import { useState } from 'react'
import * as api from '@/api/endpoints'
import { Switch } from '@/components/ui/switch'
import { chatRoutePath, navigate } from '@/hooks/use-hash-route'
import { useNow } from '@/hooks/use-now'
import { useChat } from '@/state/chat-context'
import { scheduleFinished, scheduleNextLine, useSchedules } from './background-data'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

/**
 * Reminders and check-ins across all chats. The agent sets them up when asked in a chat; here they
 * can be paused, tried, or removed.
 */
export function SchedulesList() {
  const { openSession } = useChat()
  const { schedules, error, busy, act } = useSchedules()
  const [confirming, setConfirming] = useState<string | null>(null)
  const [ran, setRan] = useState<string | null>(null)
  const now = useNow(30_000)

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
              {scheduleNextLine(schedule, now)}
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
                  disabled={busy !== null || scheduleFinished(schedule)}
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
