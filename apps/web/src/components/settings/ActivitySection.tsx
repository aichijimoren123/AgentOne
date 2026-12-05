import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { chatRoutePath, navigate } from '@/hooks/use-hash-route'
import { useNow } from '@/hooks/use-now'
import { formatRelative } from '@/lib/time'
import { useChat } from '@/state/chat-context'
import { useServerEvents } from '@/state/events-context'
import type { BackgroundTask, WakeActivity, WakeSource } from '@/types'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

const SOURCE: Record<WakeSource, string> = {
  manual: 'Test event',
  schedule: 'Reminder',
  webhook: 'Webhook',
  task: 'Background task',
}

/** What background events did, and which commands are running for chats. */
export function ActivitySection() {
  return (
    <>
      <TasksGroup />
      <EventsGroup />
    </>
  )
}

function useOpenChat() {
  const { openSession } = useChat()
  return (sessionId: string) => {
    openSession(sessionId)
    navigate(chatRoutePath())
  }
}

function ChatLink({ sessionId, title }: { sessionId: string; title: string }) {
  const openChat = useOpenChat()
  return (
    <button
      type="button"
      className="underline decoration-border-strong underline-offset-2 hover:text-foreground"
      onClick={() => openChat(sessionId)}
    >
      {title}
    </button>
  )
}

function EventsGroup() {
  const [events, setEvents] = useState<WakeActivity[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useNow(30_000)

  const load = useCallback(() => {
    api
      .listActivity()
      .then((list) => {
        setEvents(list)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load activity.')))
  }, [])
  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'wakes' || event.type === 'session-deleted' || event.type === 'hello') load()
  })

  async function cancel(id: string) {
    setBusy(id)
    try {
      await api.cancelWake(id)
      load()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not cancel it.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <SettingsGroup
      title="Recent events"
      footer="Every background event and what became of it. The model decides whether an event is worth saying; your rules can hold it back or drop it first."
    >
      {events === null && !error ? <SettingsRow label="Loading…" /> : null}
      {events?.length === 0 ? (
        <SettingsRow label={<span className="text-muted-foreground">Nothing yet.</span>} />
      ) : null}
      {events?.map((event) => (
        <SettingsRow
          key={event.id}
          label={<span className="break-words">{event.summary}</span>}
          hint={
            <>
              {SOURCE[event.source]}
              {event.urgent ? ' (urgent)' : ''} · <ChatLink sessionId={event.sessionId} title={event.sessionTitle} /> ·{' '}
              {formatRelative(event.createdAt)}
              <br />
              <span className={event.status === 'failed' ? 'text-destructive' : undefined}>{outcome(event)}</span>
            </>
          }
        >
          {event.status === 'pending' ? (
            <RowButton disabled={busy !== null} onClick={() => void cancel(event.id)}>
              Cancel
            </RowButton>
          ) : null}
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

function outcome(event: WakeActivity) {
  const why = (text: string | null) => (text ? `: ${text}` : '')
  switch (event.status) {
    case 'pending':
      return event.hold ? `Waiting${why(event.reason)}` : 'Waiting its turn'
    case 'judging':
      return 'Deciding whether to say something…'
    case 'speaking':
      return 'Speaking up in the chat…'
    case 'silent':
      return `Not worth telling${why(event.reason)}`
    case 'suppressed':
      return `Dropped${why(event.reason)}`
    case 'notified':
      return `Told the chat${why(event.reason)}`
    case 'failed':
      return `Failed${why(event.error)}`
    case 'expired':
      return 'Expired before it could go out'
    case 'cancelled':
      return event.error ? `Stopped${why(event.error)}` : 'Cancelled'
  }
}

function TasksGroup() {
  const [tasks, setTasks] = useState<BackgroundTask[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const now = useNow(5_000)

  const load = useCallback(() => {
    api
      .listTasks()
      .then((list) => {
        setTasks(list)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load background tasks.')))
  }, [])
  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'tasks' || event.type === 'session-deleted' || event.type === 'hello') load()
  })

  async function cancel(id: string) {
    setBusy(id)
    try {
      await api.cancelTask(id)
      load()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not stop it.'))
    } finally {
      setBusy(null)
    }
  }

  return (
    <SettingsGroup
      title="Background tasks"
      footer="Commands the agent runs for a chat after you approve them, and scheduled checks. When one ends, its chat wakes up with the result."
    >
      {tasks === null && !error ? <SettingsRow label="Loading…" /> : null}
      {tasks?.length === 0 ? <SettingsRow label={<span className="text-muted-foreground">None yet.</span>} /> : null}
      {tasks?.map((task) => (
        <div key={task.id}>
          <SettingsRow
            label={<span className="break-words">{task.note}</span>}
            hint={
              <>
                <code className="font-mono text-[12px] break-all text-foreground/75">
                  {task.command.split('\n')[0]}
                </code>
                <br />
                {task.origin === 'schedule' ? 'Scheduled check in' : 'Started in'}{' '}
                <ChatLink sessionId={task.sessionId} title={task.sessionTitle} /> ·{' '}
                <span
                  className={task.status === 'failed' || task.status === 'timed_out' ? 'text-destructive' : undefined}
                >
                  {taskStatus(task, now)}
                </span>
              </>
            }
          >
            <div className="flex items-center gap-2 sm:justify-end">
              {task.output ? (
                <RowButton aria-expanded={open === task.id} onClick={() => setOpen(open === task.id ? null : task.id)}>
                  {open === task.id ? 'Hide output' : 'Output'}
                </RowButton>
              ) : null}
              {task.status === 'running' || task.status === 'queued' ? (
                <RowButton disabled={busy !== null} onClick={() => void cancel(task.id)}>
                  Stop
                </RowButton>
              ) : null}
            </div>
          </SettingsRow>
          {open === task.id ? (
            <pre className="mb-3 max-h-60 overflow-auto rounded-md bg-card p-2 font-mono text-[12px] whitespace-pre-wrap text-foreground/80">
              {task.output}
            </pre>
          ) : null}
        </div>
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

function taskStatus(task: BackgroundTask, now: number) {
  const took = (end: number) => duration(end - (task.startedAt ?? task.createdAt))
  switch (task.status) {
    case 'queued':
      return 'Waiting for a free slot'
    case 'running':
      return `Running for ${took(now)}`
    case 'done':
      return `Done in ${took(task.finishedAt ?? now)} · ${formatRelative(task.finishedAt ?? task.createdAt)}`
    case 'failed':
      return `Failed${task.exitCode === null ? '' : ` with exit code ${task.exitCode}`} · ${formatRelative(task.finishedAt ?? task.createdAt)}`
    case 'timed_out':
      return `Stopped at its time limit after ${took(task.finishedAt ?? now)}`
    case 'cancelled':
      return 'Stopped'
    case 'interrupted':
      return 'Interrupted when the desk server stopped'
  }
}

function duration(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${String(seconds % 60).padStart(2, '0')}s`
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`
}
