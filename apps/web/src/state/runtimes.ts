import { create } from 'zustand'
import * as api from '@/api/endpoints'
import { readStored, writeStored } from '@/lib/storage'
import type { AgentRuntime, RuntimeId, RuntimeSupport, Session } from '@/types'

/**
 * The agents this host can run chats on (docs/plan/codex-runtime.md), and the one a new chat starts with. A chat
 * keeps its agent for life; the choice is remembered in this browser and falls back to pi on a host without it.
 */

const RUNTIME_KEY = 'agent-desk.runtime'

type RuntimesState = {
  runtimes: AgentRuntime[]
  chosen: RuntimeId
  choose: (id: RuntimeId) => void
  /** Reads the host's list again. A host from before this has no such route: pi only. */
  load: () => Promise<void>
}

let latest = 0

export const useRuntimes = create<RuntimesState>((set) => ({
  runtimes: [],
  chosen: readStored(RUNTIME_KEY) === 'codex' ? 'codex' : 'pi',
  choose(id) {
    writeStored(RUNTIME_KEY, id)
    set({ chosen: id })
  },
  async load() {
    const request = ++latest
    const runtimes = await api.listRuntimes().catch(() => [])
    if (request === latest) set({ runtimes })
  },
}))

/** What a new chat will run on here. */
export function newChatRuntime({ runtimes, chosen }: Pick<RuntimesState, 'runtimes' | 'chosen'>): RuntimeId {
  return runtimes.some((item) => item.id === chosen && item.available) ? chosen : 'pi'
}

export const runtimeOf = (session: Pick<Session, 'runtime'>): RuntimeId => session.runtime ?? 'pi'

export const runtimeName = (id: RuntimeId) => (id === 'codex' ? 'Codex' : 'Default')

/**
 * Whether the chat's agent can do this; controls for what it cannot are left out. pi does everything. Another
 * agent's list may still be loading, and until then it only takes messages.
 */
export function useCan(
  session: Pick<Session, 'runtime' | 'external'> | null | undefined,
  feature: keyof RuntimeSupport,
): boolean {
  const id = session ? runtimeOf(session) : 'pi'
  return useRuntimes(
    (state) =>
      !session?.external && (id === 'pi' || Boolean(state.runtimes.find((item) => item.id === id)?.supports[feature])),
  )
}
