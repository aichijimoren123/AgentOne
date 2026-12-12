import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { useChat } from '@/state/chat-context'
import { useServerEvents } from '@/state/events-context'
import type { ModelOption, Provider } from '@/types'

/*
 * What Models works with, shared by the desktop section and the phone pages: the providers pi knows and their
 * keys, and which models the composer offers. Everything is stored by pi and shared with the `pi` command line.
 */

/**
 * The last provider list loaded, so a page opened next (a provider, Add Provider) shows it at once while it
 * reloads, instead of a blank moment on every push.
 */
let lastProviders: Provider[] | null = null

/** The providers, reloaded when models change on the server; `changed` after a key is saved or removed. */
export function useProviders() {
  const { refreshModels } = useChat()
  const [providers, setProviders] = useState<Provider[] | null>(lastProviders)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api
      .listProviders()
      .then((list) => {
        lastProviders = list
        setProviders(list)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load providers.')))
  }, [])

  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'models' || event.type === 'hello') load()
  })

  const changed = useCallback(async () => {
    load()
    await refreshModels()
  }, [load, refreshModels])

  return { providers, error, changed }
}

/** Where a configured provider's credentials come from, in a few words. */
export function sourceHint(provider: Provider) {
  if (provider.oauthSignedIn) return 'Signed in through pi'
  switch (provider.source) {
    case 'stored':
      return 'API key saved in pi'
    case 'environment':
      return provider.sourceLabel ? `From ${provider.sourceLabel}` : 'From the environment'
    case 'runtime':
      return 'Key set for this server run'
    case 'models_json_key':
    case 'models_json_command':
      return 'From models.json'
    default:
      return 'Configured'
  }
}

/** How a provider not set up yet is added. */
export function setupHint(provider: Provider) {
  const count = plural(provider.modelCount, 'model')
  if (!provider.acceptsApiKey) return `Sign in with pi · ${count}`
  return provider.oauthName ? `API key, or sign in with pi · ${count}` : `API key · ${count}`
}

export function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

/**
 * Which models the composer offers, and pi's default. A switch shows its new state at once (`pending`) and
 * settles when the server answers. At least one model stays on.
 */
export function useEnabledModels() {
  const { allModels, defaultModel, modelsLoaded, refreshModels, setModel } = useChat()
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<Record<string, boolean>>({})

  const enabledOf = (model: ModelOption) => pending[model.id] ?? model.enabled
  const enabledCount = allModels.filter(enabledOf).length

  async function save(changes: Record<string, boolean>) {
    const next = { ...pending, ...changes }
    const ids = allModels.filter((model) => next[model.id] ?? model.enabled).map((model) => model.id)
    if (ids.length === 0) {
      setError('Keep at least one model enabled.')
      return
    }
    setPending(next)
    setError(null)
    try {
      await api.setEnabledModels(ids.length === allModels.length ? null : ids)
      await refreshModels()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not save the enabled models.'))
    } finally {
      setPending((current) => {
        const rest = { ...current }
        for (const id of Object.keys(changes)) delete rest[id]
        return rest
      })
    }
  }

  async function enableAll() {
    setError(null)
    try {
      await api.setEnabledModels(null)
      await refreshModels()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not enable every model.'))
    }
  }

  async function makeDefault(id: string) {
    setError(null)
    try {
      await api.setDefaultModel(id)
      setModel(id)
      await refreshModels()
      return true
    } catch (reason) {
      setError(errorMessage(reason, 'Could not set the default model.'))
      return false
    }
  }

  return { allModels, defaultModel, modelsLoaded, enabledOf, enabledCount, save, enableAll, makeDefault, error }
}

/** Saves a provider's key. From another device the save asks for the terminal code first. */
export function useSaveKey(provider: Provider | undefined, onSaved: () => Promise<void>) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save() {
    if (!provider || !key.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      await api.saveProviderKey(provider.id, key.trim())
      setKey('')
      setBusy(false)
      await onSaved()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not save the key.'))
      setBusy(false)
    }
  }

  return {
    key,
    setKey: (value: string) => {
      setKey(value)
      setError(null)
    },
    busy,
    error,
    save,
  }
}
