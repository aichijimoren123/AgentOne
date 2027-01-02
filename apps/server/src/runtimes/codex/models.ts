import { HttpError } from '../../http/errors.ts'
import type { ModelDTO } from '../../types.ts'
import type { ModelListDTO } from '../runtime.ts'
import type { AppServer } from './app-server.ts'
import type { CodexModel, ReasoningEffort } from './protocol.ts'

const PREFIX = 'codex/'
const CACHE_MS = 60_000
/** The desk's levels. Codex also has `ultra` and `persistent` on some models, which the picker does not know. */
const LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/** `codex/gpt-6` → `gpt-6`. Codex's own ids may hold slashes too (a configured gateway). */
export function modelOf(id: string) {
  if (!id.startsWith(PREFIX) || id.length === PREFIX.length) throw new HttpError(400, 'Pick one of Codex’s models.')
  return id.slice(PREFIX.length)
}

export function effortOf(level: string | undefined): ReasoningEffort | undefined {
  return level === 'off' ? 'none' : level
}

const levelOf = (effort: ReasoningEffort) => (effort === 'none' ? 'off' : effort)

/** The models Codex offers on this machine: its account's, or its `config.toml` provider's. */
export function createCodexModels(server: AppServer) {
  let cached: { at: number; list: Promise<ModelListDTO> } | null = null

  async function load(): Promise<ModelListDTO> {
    const connection = await server.connect()
    const { account, requiresOpenaiAuth } = await connection.request<{ account: unknown; requiresOpenaiAuth: boolean }>(
      'account/read',
      {},
    )
    if (requiresOpenaiAuth && !account) {
      throw new HttpError(409, 'Codex is not signed in. Run `codex login` on this machine.')
    }
    const found: CodexModel[] = []
    let cursor: string | null = null
    do {
      const page: { data: CodexModel[]; nextCursor?: string | null } = await connection.request('model/list', {
        cursor,
      })
      found.push(...page.data)
      cursor = page.nextCursor ?? null
    } while (cursor)
    const shown = found.filter((model) => !model.hidden)
    const preferred = shown.find((model) => model.isDefault) ?? shown[0]
    return {
      models: shown.map(toDTO),
      defaultModel: preferred ? PREFIX + preferred.model : null,
      defaultThinkingLevel: preferred?.defaultReasoningEffort ? levelOf(preferred.defaultReasoningEffort) : null,
      allEnabled: true,
    }
  }

  return {
    list() {
      if (cached && Date.now() - cached.at < CACHE_MS) return cached.list
      const entry = { at: Date.now(), list: load() }
      cached = entry
      // A failure is not kept: signing in is the next thing the user does.
      entry.list.catch(() => {
        if (cached === entry) cached = null
      })
      return entry.list
    },
  }
}

function toDTO(model: CodexModel): ModelDTO {
  const offered = (model.supportedReasoningEfforts ?? []).map((item) => levelOf(item.reasoningEffort))
  const levels = LEVELS.filter((level) => offered.includes(level))
  return {
    id: PREFIX + model.model,
    name: model.displayName || model.model,
    provider: 'codex',
    reasoning: levels.some((level) => level !== 'off'),
    thinkingLevels: levels.length ? levels : ['off'],
    images: model.inputModalities?.includes('image') ?? true,
    enabled: true,
  }
}
