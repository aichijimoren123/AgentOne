import type { Database } from 'bun:sqlite'
import type { Hub } from '../events/hub.ts'
import {
  dueSchedules,
  fireSchedule,
  getSchedule,
  nextScheduleTime,
  setScheduleEnabled,
  type FireResult,
} from './schedule-store.ts'
import type { Waker } from '../wake/wake.ts'

/** Timers drift and machines sleep; never wait longer than this before looking again. */
const MAX_TIMER_MS = 60 * 60 * 1000

/**
 * Fires due schedules as wake events. One timer for the soonest run; anything missed while the server
 * was off fires once at startup. What happens next (rules, the model's decision) is the waker's job.
 */
export function createScheduler({
  db,
  hub,
  waker,
  startTasks,
  now = Date.now,
}: {
  db: Database
  hub: Hub
  waker: Waker
  /** A scheduled check queued a task: let the task runner start it. */
  startTasks: () => void
  now?: () => number
}) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let disposed = false

  function check() {
    if (disposed) return
    let fired = false
    for (const schedule of dueSchedules(db, now())) {
      try {
        followUp(schedule.sessionId, fireSchedule(db, schedule.id, now()))
      } catch (error) {
        // Off, so a schedule that cannot fire is not due again on every tick.
        console.error('could not fire a schedule; pausing it', error)
        setScheduleEnabled(db, schedule.id, false, now())
      }
      fired = true
    }
    if (fired) hub.broadcast({ type: 'schedules' })
    arm()
  }

  function followUp(sessionId: string, result: FireResult | null) {
    if (!result?.created) return
    if (result.task) startTasks()
    else waker.wakeUp(sessionId)
  }

  function arm() {
    if (disposed) return
    if (timer) clearTimeout(timer)
    timer = undefined
    const next = nextScheduleTime(db)
    if (next === null) return
    timer = setTimeout(check, Math.min(Math.max(0, next - now()), MAX_TIMER_MS))
  }

  check()

  return {
    /** A schedule was created, changed or removed: look again. */
    changed() {
      hub.broadcast({ type: 'schedules' })
      check()
    },

    /** Fires an active schedule now, leaving its next run where it was. Null when it is paused or gone. */
    runNow(id: string) {
      const schedule = getSchedule(db, id)
      const result = fireSchedule(db, id, now(), true)
      if (!schedule || !result) return null
      followUp(schedule.sessionId, result)
      hub.broadcast({ type: 'schedules' })
      return { event: result.event ?? null, task: result.task ?? null, schedule: getSchedule(db, id) }
    },

    /** For tests: run the due check as the timer would. */
    check,

    dispose() {
      disposed = true
      if (timer) clearTimeout(timer)
    },
  }
}

export type Scheduler = ReturnType<typeof createScheduler>
