import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import type { Database } from 'bun:sqlite'
import { expandHome } from './agent.ts'
import { getSession } from './db.ts'
import type { Hub } from './hub.ts'
import { getSchedule } from './schedule-store.ts'
import {
  countActiveTasks,
  createTask,
  finishTask,
  getTask,
  markTaskStarted,
  tasksWithStatus,
  type StoredTask,
  type TaskInput,
} from './task-store.ts'
import type { WakeInput } from './wake-store.ts'

/** At most this many commands run at once; the rest wait in order. */
export const MAX_RUNNING_TASKS = 4
/** Queued and running together. A loop of background starts stops here. */
export const MAX_ACTIVE_TASKS = 20
export const DEFAULT_TASK_TIMEOUT_MS = 10 * 60_000
export const MAX_TASK_TIMEOUT_MS = 6 * 60 * 60_000
const KEEP_OUTPUT = 16_000
const EVENT_OUTPUT = 4_000
const KILL_GRACE_MS = 5_000

type Running = {
  child: ChildProcess
  output: string
  timer: ReturnType<typeof setTimeout>
  /** Why it is being stopped, when the desk stops it. */
  stopping: 'timed_out' | 'cancelled' | 'discard' | 'interrupted' | null
}

type RunnerOptions = {
  db: Database
  hub: Hub
  /** Stores the result as a wake event and starts on it. */
  enqueue: (input: WakeInput) => void
  now?: () => number
}

/**
 * Runs commands in the background for chats: ones the user approved in a chat, and scheduled checks.
 * Each ends as a wake event carrying the exit code and the end of the output, so the model can decide
 * whether the result is worth telling. A command that never finishes is stopped at its timeout.
 */
export function createTaskRunner({ db, hub, enqueue, now = Date.now }: RunnerOptions) {
  const running = new Map<string, Running>()
  let disposed = false

  recover()

  /** Tasks the last server left running are gone; say so. Tasks it queued start now. */
  function recover() {
    for (const task of tasksWithStatus(db, 'running')) {
      const ended = finishTask(db, task.id, { status: 'interrupted' }, now())
      if (ended) report(ended)
    }
    pump()
  }

  function changed() {
    if (!disposed) hub.broadcast({ type: 'tasks' })
  }

  /** Starts queued tasks while there is room. */
  function pump() {
    if (disposed) return
    for (const task of tasksWithStatus(db, 'queued')) {
      if (running.size >= MAX_RUNNING_TASKS) break
      launch(task)
    }
  }

  function launch(task: StoredTask) {
    const session = getSession(db, task.sessionId)
    if (session?.host) {
      // Never fall back to a same-named folder on this machine.
      const ended = finishTask(
        db,
        task.id,
        {
          status: 'failed',
          output: `Background commands run on the desk machine, and this project is on the SSH host ${session.host}. Use bash instead.`,
        },
        now(),
      )
      if (ended) report(ended)
      changed()
      return
    }
    const cwd = session ? expandHome(session.workspacePath) : ''
    if (!session || !existsSync(cwd) || !statSync(cwd).isDirectory()) {
      const ended = finishTask(
        db,
        task.id,
        { status: 'failed', output: `The workspace folder ${session?.workspacePath ?? ''} does not exist.` },
        now(),
      )
      if (ended) report(ended)
      changed()
      return
    }
    if (!markTaskStarted(db, task.id, now())) return
    // Its own process group, so stopping it also stops whatever it started.
    const child = spawn('/bin/bash', ['-c', task.command], {
      cwd,
      env: process.env,
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const entry: Running = {
      child,
      output: '',
      stopping: null,
      timer: setTimeout(() => stop(task.id, 'timed_out'), task.timeoutMs),
    }
    running.set(task.id, entry)
    const append = (chunk: Buffer) => {
      entry.output = (entry.output + chunk.toString('utf8')).slice(-KEEP_OUTPUT)
    }
    child.stdout?.on('data', append)
    child.stderr?.on('data', append)
    let ended = false
    const end = (code: number | null, error?: Error) => {
      if (ended) return
      ended = true
      clearTimeout(entry.timer)
      running.delete(task.id)
      if (entry.stopping === 'discard' || entry.stopping === 'interrupted') return
      const output = error ? `${entry.output}\n${error.message}`.trim() : entry.output
      const status =
        entry.stopping === 'timed_out'
          ? 'timed_out'
          : entry.stopping === 'cancelled'
            ? 'cancelled'
            : code === 0
              ? 'done'
              : 'failed'
      const finished = finishTask(db, task.id, { status, exitCode: code, output }, now())
      // Someone stopped it on purpose; nobody needs to be told.
      if (finished && status !== 'cancelled') report(finished)
      changed()
      pump()
    }
    child.on('error', (error) => end(null, error))
    child.on('close', (code) => end(code))
    changed()
  }

  function stop(id: string, reason: NonNullable<Running['stopping']>) {
    const entry = running.get(id)
    if (!entry) return
    entry.stopping = reason
    signal(entry.child, 'SIGTERM')
    const force = setTimeout(() => signal(entry.child, 'SIGKILL'), KILL_GRACE_MS)
    force.unref?.()
  }

  /** The result becomes a wake event for the chat. */
  function report(task: StoredTask) {
    const schedule = task.scheduleId ? getSchedule(db, task.scheduleId) : null
    const duration = task.startedAt && task.finishedAt ? Math.round((task.finishedAt - task.startedAt) / 1000) : null
    const result =
      task.status === 'done'
        ? 'finished'
        : task.status === 'timed_out'
          ? `was stopped after ${Math.round(task.timeoutMs / 60_000)} minutes`
          : task.status === 'interrupted'
            ? 'was interrupted because the desk server stopped'
            : `failed${task.exitCode === null ? '' : ` with exit code ${task.exitCode}`}`
    enqueue({
      sessionId: task.sessionId,
      source: 'task',
      // The note is in the user's words; the outcome is data next to it.
      summary: task.note,
      payload: {
        taskId: task.id,
        command: task.command,
        result: `The command ${result}.`,
        status: task.status,
        exitCode: task.exitCode,
        ...(duration === null ? {} : { durationSeconds: duration }),
        output: task.output.slice(-EVENT_OUTPUT),
        ...(schedule ? { scheduledCheck: schedule.description } : {}),
      },
      dedupeKey: `task:${task.id}`,
      occurredAt: task.finishedAt ?? now(),
      expiresAt: task.expiresAt,
      urgent: task.urgent,
    })
  }

  return {
    /** Queues a command for a chat. A message when the desk is already running as many as it allows. */
    start(input: TaskInput): StoredTask | string {
      if (disposed) return 'The desk is shutting down.'
      const session = getSession(db, input.sessionId)
      if (session?.host)
        return `Background commands run on the desk machine, and this project is on the SSH host ${session.host}. Use bash instead.`
      if (countActiveTasks(db) >= MAX_ACTIVE_TASKS) {
        return `${MAX_ACTIVE_TASKS} background tasks are already queued or running. Wait for some to finish.`
      }
      const task = createTask(db, input, now())
      if (!task) return 'That run already has a task.'
      changed()
      pump()
      return getTask(db, task.id) ?? task
    },

    /** Tasks queued elsewhere (scheduled checks) can start. */
    pump,

    /** Stops a queued or running task. No wake event: whoever cancelled it knows. */
    cancel(id: string) {
      const task = getTask(db, id)
      if (!task || (task.status !== 'queued' && task.status !== 'running')) return null
      if (task.status === 'queued') finishTask(db, id, { status: 'cancelled' }, now())
      else stop(id, 'cancelled')
      changed()
      return getTask(db, id)
    },

    /** The chat is being deleted: stop its tasks without recording anything. */
    discardSession(sessionId: string) {
      for (const task of tasksWithStatus(db, 'queued', sessionId))
        finishTask(db, task.id, { status: 'cancelled' }, now())
      for (const task of tasksWithStatus(db, 'running', sessionId)) stop(task.id, 'discard')
    },

    /** The server is stopping. Running tasks are stopped and reported as interrupted (the next start sees the event). */
    dispose() {
      disposed = true
      for (const [id, entry] of running) {
        entry.stopping = 'interrupted'
        clearTimeout(entry.timer)
        signal(entry.child, 'SIGKILL')
        const ended = finishTask(db, id, { status: 'interrupted', output: entry.output }, now())
        if (ended) report(ended)
      }
      running.clear()
    },

    /** For tests: resolves when nothing is running. */
    async idle() {
      while (running.size || tasksWithStatus(db, 'queued').length)
        await new Promise((resolve) => setTimeout(resolve, 10))
    },
  }
}

export type TaskRunner = ReturnType<typeof createTaskRunner>

function signal(child: ChildProcess, name: NodeJS.Signals) {
  try {
    if (child.pid) process.kill(-child.pid, name)
  } catch {
    try {
      child.kill(name)
    } catch {
      // Already gone.
    }
  }
}
