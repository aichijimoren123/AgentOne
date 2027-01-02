import { getSupportedThinkingLevels, type ModelThinkingLevel } from '@earendil-works/pi-ai'
import {
  resolveModelScopeWithDiagnostics,
  SettingsManager,
  type AgentSession,
  type ModelRuntime,
} from '@earendil-works/pi-coding-agent'
import { HttpError } from '../http/errors.ts'
import { acceptsImages, modelKey } from '../runtimes/pi/pi-runtime.ts'
import type { ModelDTO, ProviderDTO } from '../types.ts'

type PiModel = NonNullable<AgentSession['model']>

const THINKING_LEVELS: readonly string[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

export function isThinkingLevel(value: unknown): value is ModelThinkingLevel {
  return typeof value === 'string' && THINKING_LEVELS.includes(value)
}

type ModelServiceOptions = {
  modelRuntime: ModelRuntime
  /** pi's config directory; `settings.json` there holds the enabled and default models. */
  agentDir: string
  /** Models to offer even when pi does not list them as available (tests, demo provider). */
  extraModels?: PiModel[]
}

/**
 * Model sources and model choice, stored where the `pi` CLI keeps them: credentials in
 * `auth.json`, enabled and default models in `settings.json`. API keys are write-only here;
 * nothing in this module returns one.
 */
export function createModelService({ modelRuntime, agentDir, extraModels = [] }: ModelServiceOptions) {
  // cwd only picks a project settings file; the agent directory has none, so only global settings apply.
  const settings = SettingsManager.create(agentDir, agentDir)

  async function available(): Promise<PiModel[]> {
    const seen = new Set<string>()
    const list: PiModel[] = []
    for (const model of [...(await modelRuntime.getAvailable()), ...extraModels]) {
      const key = modelKey(model)
      if (seen.has(key)) continue
      seen.add(key)
      list.push(model)
    }
    return list
  }

  /** Model keys `enabledModels` selects, or null when it is unset (every model is enabled). */
  async function enabledKeys(models: PiModel[]): Promise<Set<string> | null> {
    const patterns = settings.getEnabledModels()
    if (!patterns?.length) return null
    // pi's resolver understands the CLI's globs and `:thinking` suffixes; extras are matched exactly.
    const { scopedModels } = await resolveModelScopeWithDiagnostics(patterns, modelRuntime)
    const keys = new Set(scopedModels.map((scoped) => modelKey(scoped.model)))
    const exact = new Set(patterns.map((pattern) => pattern.toLowerCase()))
    for (const model of models) if (exact.has(modelKey(model).toLowerCase())) keys.add(modelKey(model))
    return keys
  }

  async function listModels(): Promise<{
    models: ModelDTO[]
    defaultModel: string | null
    defaultThinkingLevel: ModelThinkingLevel | null
    allEnabled: boolean
  }> {
    await settings.reload()
    const models = await available()
    const enabled = await enabledKeys(models)
    const list: ModelDTO[] = models.map((model) => ({
      id: modelKey(model),
      name: model.name || model.id,
      provider: model.provider,
      reasoning: Boolean(model.reasoning),
      thinkingLevels: getSupportedThinkingLevels(model),
      images: acceptsImages(model),
      contextWindow:
        typeof model.contextWindow === 'number' && model.contextWindow > 0 ? model.contextWindow : undefined,
      maxTokens: typeof model.maxTokens === 'number' && model.maxTokens > 0 ? model.maxTokens : undefined,
      enabled: enabled === null || enabled.has(modelKey(model)),
    }))
    const provider = settings.getDefaultProvider()
    const id = settings.getDefaultModel()
    const preferred = provider && id ? `${provider}/${id}` : null
    const usable = list.filter((model) => model.enabled)
    const defaultModel = usable.find((model) => model.id === preferred)?.id ?? usable[0]?.id ?? list[0]?.id ?? null
    const defaultThinkingLevel = settings.getDefaultThinkingLevel() ?? null
    return { models: list, defaultModel, defaultThinkingLevel, allEnabled: enabled === null }
  }

  async function listProviders(): Promise<ProviderDTO[]> {
    const credentials = await modelRuntime.listCredentials()
    const oauthStored = new Set(credentials.filter((item) => item.type === 'oauth').map((item) => item.providerId))
    const providers = modelRuntime.getProviders().map((provider): ProviderDTO => {
      const status = modelRuntime.getProviderAuthStatus(provider.id)
      return {
        id: provider.id,
        name: provider.name || provider.id,
        configured: status.configured,
        source: status.source ?? null,
        sourceLabel: status.label ?? null,
        oauthSignedIn: oauthStored.has(provider.id),
        acceptsApiKey: Boolean(provider.auth.apiKey?.login),
        oauthName: provider.auth.oauth ? (provider.auth.oauth.loginLabel ?? provider.auth.oauth.name) : null,
        modelCount: modelRuntime.getModels(provider.id).length,
      }
    })
    return providers.sort((a, b) => Number(b.configured) - Number(a.configured) || a.name.localeCompare(b.name, 'en'))
  }

  function requireProvider(providerId: string) {
    const provider = modelRuntime.getProvider(providerId)
    if (!provider) throw new HttpError(404, 'pi does not know that provider.')
    return provider
  }

  /** Saves an API key to pi's `auth.json` through the provider's own login flow. */
  async function setApiKey(providerId: string, key: string) {
    const provider = requireProvider(providerId)
    if (!provider.auth.apiKey?.login) {
      throw new HttpError(400, `${provider.name} does not take an API key here. Set it up with the pi command line.`)
    }
    let answered = false
    try {
      await modelRuntime.login(providerId, 'api_key', {
        prompt: async (prompt) => {
          // Standard providers ask once for the secret. Anything else needs fields this form does not have.
          if (prompt.type !== 'secret' || answered) {
            throw new HttpError(400, `${provider.name} needs more than an API key. Set it up with the pi command line.`)
          }
          answered = true
          return key
        },
        notify: () => {},
      })
    } catch (error) {
      if (error instanceof HttpError) throw error
      throw new HttpError(400, `Could not save the key: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Removes the credential saved in `auth.json`. Keys from environment variables are not touched. */
  async function removeCredential(providerId: string) {
    requireProvider(providerId)
    const stored = (await modelRuntime.listCredentials()).some((item) => item.providerId === providerId)
    if (!stored) throw new HttpError(409, 'Nothing is saved for that provider; its key comes from elsewhere.')
    await modelRuntime.logout(providerId)
  }

  /** `null` clears the setting, which enables every available model. */
  async function setEnabledModels(ids: string[] | null) {
    await settings.reload()
    if (ids === null) {
      settings.setEnabledModels(undefined)
    } else {
      const known = new Set((await available()).map(modelKey))
      const unknown = ids.find((id) => !known.has(id))
      if (unknown) throw new HttpError(400, `${unknown} is not an available model.`)
      if (ids.length === 0) throw new HttpError(400, 'Keep at least one model enabled.')
      settings.setEnabledModels(ids)
    }
    await settings.flush()
  }

  async function setDefaultModel(id: string) {
    await settings.reload()
    const model = (await available()).find((item) => modelKey(item) === id)
    if (!model) throw new HttpError(400, `${id} is not an available model.`)
    settings.setDefaultModelAndProvider(model.provider, model.id)
    await settings.flush()
  }

  return { listModels, listProviders, setApiKey, removeCredential, setEnabledModels, setDefaultModel }
}

export type ModelService = ReturnType<typeof createModelService>
