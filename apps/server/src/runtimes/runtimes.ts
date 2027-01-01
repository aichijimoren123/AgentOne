import type { Database } from 'bun:sqlite'
import { getMessage, getSessionRuntime } from '../chat/session-store.ts'
import { HttpError } from '../http/errors.ts'
import type { RuntimeDTO, RuntimeId } from '../types.ts'
import type { AgentRuntime } from './runtime.ts'

export const RUNTIME_IDS: readonly RuntimeId[] = ['pi', 'codex']

export function isRuntimeId(value: unknown): value is RuntimeId {
  return RUNTIME_IDS.includes(value as RuntimeId)
}

/** Every runtime behind one door: a call about a chat goes to the runtime that chat was created with. */
export function createRuntimes(db: Database, list: AgentRuntime[]) {
  const byId = new Map(list.map((runtime) => [runtime.id, runtime]))

  function runtime(id: RuntimeId): AgentRuntime {
    const found = byId.get(id)
    if (!found) throw new HttpError(400, `This machine cannot run ${id} chats.`)
    return found
  }

  /** A chat that is gone has nothing running anywhere; pi answers for it, with its usual 404. */
  const of = (sessionId: string) => runtime(getSessionRuntime(db, sessionId) ?? 'pi')

  const forward =
    <K extends SessionMethod>(name: K) =>
    (sessionId: string, ...rest: Tail<Parameters<AgentRuntime[K]>>) =>
      (of(sessionId)[name] as (...args: unknown[]) => unknown)(sessionId, ...rest) as ReturnType<AgentRuntime[K]>

  return {
    runtime,
    of,
    describe: (): Promise<RuntimeDTO[]> => Promise.all(list.map((item) => item.describe())),
    loadedSessionIds: () => list.flatMap((item) => item.loadedSessionIds()),

    isBusy: forward('isBusy'),
    startTurn: forward('startTurn'),
    abort: forward('abort'),
    recheckApprovals: forward('recheckApprovals'),
    promote: forward('promote'),
    withdraw: forward('withdraw'),
    contextUsage: forward('contextUsage'),
    forkSession: forward('forkSession'),
    startCompaction: forward('startCompaction'),
    runWake: forward('runWake'),
    wakeDelivered: forward('wakeDelivered'),
    rename: forward('rename'),
    tell: forward('tell'),
    closeSession: forward('closeSession'),
    discardTranscript: forward('discardTranscript'),

    decide(toolId: string, decision: Parameters<AgentRuntime['decide']>[1]) {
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

type Tail<T extends unknown[]> = T extends [unknown, ...infer Rest] ? Rest : never
/** The methods whose first argument is the chat. */
type SessionMethod =
  | 'isBusy'
  | 'startTurn'
  | 'abort'
  | 'recheckApprovals'
  | 'promote'
  | 'withdraw'
  | 'contextUsage'
  | 'forkSession'
  | 'startCompaction'
  | 'runWake'
  | 'wakeDelivered'
  | 'rename'
  | 'tell'
  | 'closeSession'
  | 'discardTranscript'
