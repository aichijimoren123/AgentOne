import type { Database } from 'bun:sqlite'
import { getMessage, getSessionRuntime } from '../chat/session-store.ts'
import { HttpError } from '../http/errors.ts'
import type { Decision } from '../types.ts'
import type { AgentRuntime } from './runtime.ts'

/** Every runtime behind one door: a call about a chat goes to the runtime that chat was created with. */
export function createRuntimes(db: Database, list: AgentRuntime[]) {
  function runtime(id: unknown): AgentRuntime {
    const found = list.find((item) => item.id === id)
    if (!found) throw new HttpError(400, 'Unknown agent runtime.')
    return found
  }

  function of(sessionId: string) {
    const id = getSessionRuntime(db, sessionId)
    if (!id) throw new HttpError(404, 'Session not found.')
    return runtime(id)
  }

  return {
    runtime,
    of,
    describe: () => Promise.all(list.map((item) => item.describe())),
    loadedSessionIds: () => list.flatMap((item) => item.loadedSessionIds()),
    isBusy: (id: string) => list.some((item) => item.isBusy(id)),
    closeSession: (id: string) => of(id).closeSession(id),
    async abort(id: string) {
      return of(id).abort(id)
    },
    contextUsage: (id: string, model?: string | null) => of(id).contextUsage(id, model),
    promote: (id: string, message: string) => of(id).promote(id, message),
    withdraw: (id: string, message: string) => of(id).withdraw(id, message),
    forkSession: (id: string, message?: string | null) => of(id).forkSession(id, message),
    startCompaction: (id: string, model: string) => of(id).startCompaction(id, model),
    runWake: (id: string, input: Parameters<AgentRuntime['runWake']>[1]) => of(id).runWake(id, input),

    decide(toolId: string, decision: Decision) {
      const message = getMessage(db, toolId)
      if (!message || message.role !== 'tool') throw new HttpError(404, 'Tool call not found.')
      return of(message.sessionId).decide(toolId, decision)
    },

    async dispose() {
      await Promise.allSettled(list.map((item) => item.dispose()))
    },
  }
}

export type Runtimes = ReturnType<typeof createRuntimes>
