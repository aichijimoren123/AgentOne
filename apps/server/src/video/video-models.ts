import type { Database } from 'bun:sqlite'
import type { AgentSession, ModelRuntime } from '@earendil-works/pi-coding-agent'
import { deleteSetting, getSetting, setSetting } from '../db/database.ts'

type PiModel = NonNullable<AgentSession['model']>
/** What a model says it reads, lowercase: `text`, `image`, `audio`, `video`. */
type Inputs = string[]

const SETTING = 'video_model'
const LIST_TTL_MS = 10 * 60_000
/** A list that failed is asked for again soon. */
const FAILED_TTL_MS = 30_000
const LIST_TIMEOUT_MS = 10_000

export type VideoModels = ReturnType<typeof createVideoModels>

/**
 * Which model watches videos for `watch_video` (docs/plan/watch-video.md).
 *
 * pi only knows text and image input, so the desk asks: an OpenAI-compatible provider's own model list says
 * which models take video (magpie's `modalities`, OpenRouter's `architecture`), and on Google's API every
 * Gemini does. The user picks one in Settings → Models; without a pick the desk takes the best it finds.
 */
export function createVideoModels({
  db,
  modelRuntime,
  extraModels = [],
  fetcher = fetch,
  now = Date.now,
}: {
  db: Database
  modelRuntime: ModelRuntime
  extraModels?: PiModel[]
  fetcher?: typeof fetch
  now?: () => number
}) {
  const lists = new Map<string, { until: number; inputs: Promise<Map<string, Inputs>> }>()

  /** The provider's model list: id → what it reads. Empty when it cannot be read or does not say. */
  function inputsOf(model: PiModel): Promise<Map<string, Inputs>> {
    const key = `${model.provider} ${model.baseUrl}`
    const cached = lists.get(key)
    if (cached && cached.until > now()) return cached.inputs
    const entry = { until: now() + LIST_TTL_MS, inputs: Promise.resolve(new Map<string, Inputs>()) }
    entry.inputs = loadInputs(model).catch(() => {
      entry.until = now() + FAILED_TTL_MS
      return new Map()
    })
    lists.set(key, entry)
    return entry.inputs
  }

  async function loadInputs(model: PiModel) {
    const auth = (await modelRuntime.getAuth(model))?.auth
    const headers = new Headers()
    for (const [name, value] of Object.entries({ ...model.headers, ...auth?.headers })) {
      if (typeof value === 'string') headers.set(name, value)
    }
    if (auth?.apiKey && !headers.has('authorization')) headers.set('authorization', `Bearer ${auth.apiKey}`)
    const base = (auth?.baseUrl ?? model.baseUrl).replace(/\/+$/, '')
    const response = await fetcher(`${base}/models`, { headers, signal: AbortSignal.timeout(LIST_TIMEOUT_MS) })
    if (!response.ok) throw new Error(`The model list answered ${response.status}.`)
    return readInputs(await response.json())
  }

  /** Every model that takes video, best first. */
  async function list(): Promise<PiModel[]> {
    const seen = new Set<string>()
    const models = [...(await modelRuntime.getAvailable()), ...extraModels].filter((model) => {
      const key = keyOf(model)
      return seen.has(key) ? false : Boolean(seen.add(key))
    })
    const found = await Promise.all(
      models.map(async (model) => {
        if (model.api === 'google-generative-ai' || model.api === 'google-vertex') {
          return /gemini-/.test(model.id) ? { model, score: score(model, ['audio']) } : null
        }
        if (model.api !== 'openai-completions') return null
        const inputs = (await inputsOf(model)).get(model.id)
        return inputs?.includes('video') ? { model, score: score(model, inputs) } : null
      }),
    )
    return found
      .filter((item) => item !== null)
      .sort((a, b) => b.score - a.score)
      .map((item) => item.model)
  }

  /** The user's pick while it still takes video, else the best one; null when no model does. */
  async function active(): Promise<PiModel | null> {
    const models = await list()
    const chosen = getSetting(db, SETTING)
    return models.find((model) => keyOf(model) === chosen) ?? models[0] ?? null
  }

  async function describe() {
    const models = await list()
    const saved = getSetting(db, SETTING)
    const chosen = models.find((model) => keyOf(model) === saved)
    const current = chosen ?? models[0]
    return {
      models: models.map((model) => ({ id: keyOf(model), name: nameOf(model), provider: model.provider })),
      /** Null is Automatic. */
      chosen: chosen ? keyOf(chosen) : null,
      active: current ? keyOf(current) : null,
    }
  }

  /** False when the model does not take video. */
  async function choose(id: string | null): Promise<boolean> {
    if (id === null) {
      deleteSetting(db, SETTING)
      return true
    }
    if (!(await list()).some((model) => keyOf(model) === id)) return false
    setSetting(db, SETTING, id)
    return true
  }

  return { active, describe, choose }
}

const keyOf = (model: PiModel) => `${model.provider}/${model.id}`
export const nameOf = (model: PiModel) => model.name || model.id

/** The two ways a list says what a model reads: magpie's and OpenRouter's. */
type ListedModel = {
  id?: unknown
  modalities?: { input?: unknown }
  architecture?: { input_modalities?: unknown }
} | null

function readInputs(body: unknown): Map<string, Inputs> {
  const out = new Map<string, Inputs>()
  const data = (body as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) return out
  for (const item of data as ListedModel[]) {
    const inputs = item?.modalities?.input ?? item?.architecture?.input_modalities
    if (typeof item?.id !== 'string' || !Array.isArray(inputs)) continue
    out.set(
      item.id,
      inputs.filter((value): value is string => typeof value === 'string').map((value) => value.toLowerCase()),
    )
  }
  return out
}

/** Hearing the sound matters most, then Gemini, then the newer version, then the full-size model. */
function score(model: PiModel, inputs: Inputs) {
  const version = Number(/gemini-(\d+(?:\.\d+)?)/.exec(model.id)?.[1] ?? 0)
  return (
    (inputs.includes('audio') ? 1_000 : 0) +
    (model.id.includes('gemini') ? 500 : 0) +
    version * 10 -
    (/lite|flash|mini/.test(model.id) ? 5 : 0)
  )
}
