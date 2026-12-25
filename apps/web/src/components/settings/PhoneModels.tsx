import { useState, type FormEvent } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import {
  PhoneBarAction,
  PhoneButtonRow,
  PhoneCheckRow,
  PhoneConfirmSheet,
  PhoneFormNote,
  PhoneGroup,
  PhoneInfoRow,
  PhoneNavRow,
  PhonePage,
  PhoneSearchField,
  PhoneSwitchRow,
  PhoneWideFieldRow,
} from '@/components/mobile/phone-form'
import { useAuth } from '@/state/auth-context'
import { useTerminals } from '@/state/terminal-context'
import type { ModelOption } from '@/types'
import {
  NO_VIDEO_MODEL_HINT,
  plural,
  setupHint,
  sourceHint,
  useEnabledModels,
  useProviders,
  useSaveKey,
  useVideoModels,
  VIDEO_MODEL_HINT,
} from './models-data'
import { PhoneBarSlot } from './PhoneBarSlot'
import { usePhoneSheetNav } from './phone-sheet-nav'

/**
 * Models on a phone (DESIGN.md → Phone → Forms): one thing per page. The section shows the default model, the
 * providers set up (each opens its own page), and how many models are on; the long lists (models, providers to
 * add) are pages of their own with a search field, and a key is typed on a page with Save in the title bar.
 */
export function PhoneModels({ subpath }: { subpath: string }) {
  const [page, id, rest] = subpath.split('/')
  if (page === 'default') return <DefaultModelPage />
  if (page === 'enabled') return <EnabledModelsPage />
  if (page === 'video') return <VideoModelPage />
  if (page === 'add' && id) return <KeyPage providerId={id} after={2} />
  if (page === 'add') return <AddProviderPage />
  if (page === 'provider' && id && rest === 'key') return <KeyPage providerId={id} after={1} />
  if (page === 'provider' && id) return <ProviderPage providerId={id} />
  return <ModelsHome />
}

function ModelsHome() {
  const nav = usePhoneSheetNav()
  const { providers, error } = useProviders()
  const { allModels, defaultModel, modelsLoaded, enabledCount } = useEnabledModels()
  const { videoModels, activeName } = useVideoModels()
  const configured = providers?.filter((provider) => provider.configured) ?? []
  const defaultName = allModels.find((model) => model.id === defaultModel)?.name

  return (
    <PhonePage>
      {modelsLoaded && allModels.length > 0 ? (
        <PhoneGroup
          label="Models"
          footer="New chats start with the default; the composer offers the models that are on."
        >
          <PhoneNavRow
            title="Default Model"
            value={defaultName ?? 'None'}
            onClick={() => nav.push('default', 'Default Model')}
          />
          <PhoneNavRow
            title="Models"
            value={
              enabledCount === allModels.length ? `All ${allModels.length}` : `${enabledCount} of ${allModels.length}`
            }
            onClick={() => nav.push('enabled', 'Models')}
          />
          {videoModels ? (
            <PhoneNavRow
              title="Video Model"
              value={videoModels.chosen ? activeName : activeName ? 'Automatic' : 'None'}
              onClick={() => nav.push('video', 'Video Model')}
            />
          ) : null}
        </PhoneGroup>
      ) : null}

      <PhoneGroup title="Providers" footer={<KeysNote />}>
        {providers === null && !error ? <PhoneInfoRow title="Loading…" /> : null}
        {configured.map((provider) => (
          <PhoneNavRow
            key={provider.id}
            title={provider.name}
            subtitle={sourceHint(provider)}
            value={plural(provider.modelCount, 'model')}
            leading={<span aria-hidden="true" className="size-2 rounded-full bg-success" />}
            onClick={() => nav.push(`provider/${provider.id}`, provider.name)}
          />
        ))}
        {providers ? (
          <PhoneButtonRow onClick={() => nav.push('add', 'Add Provider')}>Add Provider</PhoneButtonRow>
        ) : null}
      </PhoneGroup>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
    </PhonePage>
  )
}

function KeysNote() {
  const { me } = useAuth()
  const { hub, current, profile } = useTerminals()
  const agentDir = hub ? profile?.agentDir : me?.agentDir
  const where = hub ? (current?.label ?? 'the terminal') : 'the server machine'
  return (
    <>
      Keys are saved on {where}
      {agentDir ? (
        <>
          {' '}
          in <span className="font-mono break-all">{agentDir}/auth.json</span>
        </>
      ) : null}{' '}
      and are never shown again.
    </>
  )
}

/** The models that take video, to pick the one that watches for the agent. Choosing goes back. */
function VideoModelPage() {
  const nav = usePhoneSheetNav()
  const { videoModels, activeName, choose, error } = useVideoModels()
  const pick = (id: string | null) =>
    void choose(id).then((saved) => {
      if (saved) nav.back()
    })

  return (
    <PhonePage>
      {videoModels && videoModels.models.length > 0 ? (
        <PhoneGroup label="Video Model" footer={VIDEO_MODEL_HINT}>
          <PhoneCheckRow
            title="Automatic"
            subtitle={videoModels.chosen ? undefined : (activeName ?? undefined)}
            selected={videoModels.chosen === null}
            onClick={() => pick(null)}
          />
          {videoModels.models.map((model) => (
            <PhoneCheckRow
              key={model.id}
              title={model.name}
              subtitle={model.provider}
              selected={model.id === videoModels.chosen}
              onClick={() => pick(model.id)}
            />
          ))}
        </PhoneGroup>
      ) : null}
      {videoModels?.models.length === 0 ? (
        <PhoneGroup label="Video Model">
          <PhoneInfoRow title={NO_VIDEO_MODEL_HINT} />
        </PhoneGroup>
      ) : null}
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
    </PhonePage>
  )
}

/** The models the composer offers, to pick the default from. Choosing goes back. */
function DefaultModelPage() {
  const nav = usePhoneSheetNav()
  const { allModels, defaultModel, enabledOf, makeDefault, error } = useEnabledModels()
  const [query, setQuery] = useState('')
  const offered = allModels.filter(enabledOf)
  const visible = filterModels(offered, query)

  return (
    <PhonePage>
      {offered.length > 8 ? <PhoneSearchField value={query} onChange={setQuery} placeholder="Search models" /> : null}
      {byProvider(visible).map(([provider, models]) => (
        <PhoneGroup key={provider} title={provider}>
          {models.map((model) => (
            <PhoneCheckRow
              key={model.id}
              title={model.name}
              selected={model.id === defaultModel}
              onClick={() => {
                void makeDefault(model.id).then((saved) => {
                  if (saved) nav.back()
                })
              }}
            />
          ))}
        </PhoneGroup>
      ))}
      <NoMatch query={query} empty={visible.length === 0} />
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
    </PhonePage>
  )
}

/** Every model, a switch each, under its provider. */
function EnabledModelsPage() {
  const { allModels, enabledOf, enabledCount, save, enableAll, error } = useEnabledModels()
  const [query, setQuery] = useState('')
  const visible = filterModels(allModels, query)

  return (
    <PhonePage>
      {allModels.length > 8 ? <PhoneSearchField value={query} onChange={setQuery} placeholder="Search models" /> : null}
      {enabledCount < allModels.length && !query.trim() ? (
        <PhoneGroup label="All models">
          <PhoneButtonRow onClick={() => void enableAll()}>Turn On All Models</PhoneButtonRow>
        </PhoneGroup>
      ) : null}
      {byProvider(visible).map(([provider, models]) => (
        <PhoneGroup key={provider} title={provider}>
          {models.map((model) => (
            <PhoneSwitchRow
              key={model.id}
              title={model.name}
              checked={enabledOf(model)}
              onChange={(checked) => void save({ [model.id]: checked })}
            />
          ))}
        </PhoneGroup>
      ))}
      <NoMatch query={query} empty={visible.length === 0} />
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
    </PhonePage>
  )
}

/** A provider that is set up: where its key comes from, its models, and replacing or removing the key. */
function ProviderPage({ providerId }: { providerId: string }) {
  const nav = usePhoneSheetNav()
  const { providers, changed } = useProviders()
  const { allModels, enabledOf, save, error: modelsError } = useEnabledModels()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const provider = providers?.find((item) => item.id === providerId)

  if (!providers) return <PhonePage>{null}</PhonePage>
  if (!provider) return <Gone />

  const stored = provider.source === 'stored'
  const models = allModels.filter((model) => model.provider === provider.id)
  const removeLabel = provider.oauthSignedIn ? 'Sign Out' : 'Remove Key'

  async function remove() {
    if (!provider) return
    setBusy(true)
    setError(null)
    try {
      await api.removeProviderKey(provider.id)
      setConfirming(false)
      await changed()
      nav.back()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not remove it.'))
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <PhonePage>
      <PhoneGroup
        label="Credentials"
        footer={stored ? undefined : 'Set outside pi. Change or remove it where it is set.'}
      >
        <PhoneInfoRow title="Key" value={sourceHint(provider)} />
        {stored && !provider.oauthSignedIn ? (
          <PhoneNavRow title="Replace Key" onClick={() => nav.push(`provider/${provider.id}/key`, 'Replace Key')} />
        ) : null}
      </PhoneGroup>

      {models.length > 0 ? (
        <PhoneGroup title="Models">
          {models.map((model) => (
            <PhoneSwitchRow
              key={model.id}
              title={model.name}
              checked={enabledOf(model)}
              onChange={(checked) => void save({ [model.id]: checked })}
            />
          ))}
        </PhoneGroup>
      ) : null}
      {modelsError ? <PhoneFormNote tone="error">{modelsError}</PhoneFormNote> : null}

      {stored ? (
        <PhoneGroup label="Remove">
          <PhoneButtonRow tone="destructive" onClick={() => setConfirming(true)}>
            {removeLabel}
          </PhoneButtonRow>
        </PhoneGroup>
      ) : null}
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}

      <PhoneConfirmSheet
        open={confirming}
        onOpenChange={setConfirming}
        message={`Chats can no longer use ${provider.name} models until a key is added again.`}
        action={removeLabel}
        busy={busy}
        onConfirm={() => void remove()}
      />
    </PhonePage>
  )
}

/** Providers not set up yet. One that takes a key opens a page to paste it; one that only signs in says how. */
function AddProviderPage() {
  const nav = usePhoneSheetNav()
  const { providers } = useProviders()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const open = providers?.filter((provider) => !provider.configured) ?? []
  const visible = needle
    ? open.filter((provider) => `${provider.name} ${provider.id}`.toLowerCase().includes(needle))
    : open

  return (
    <PhonePage>
      <PhoneSearchField value={query} onChange={setQuery} placeholder="Search providers" />
      {visible.length > 0 ? (
        <PhoneGroup
          label="Providers"
          className="pt-4"
          footer={
            <>
              Subscriptions that only sign in, such as Claude Pro or ChatGPT, are set up from the pi command line: run{' '}
              <span className="font-mono">pi</span>, then <span className="font-mono">/login</span>.
            </>
          }
        >
          {visible.map((provider) =>
            provider.acceptsApiKey ? (
              <PhoneNavRow
                key={provider.id}
                title={provider.name}
                subtitle={setupHint(provider)}
                onClick={() => nav.push(`add/${provider.id}`, provider.name)}
              />
            ) : (
              <PhoneInfoRow key={provider.id} title={provider.name} subtitle={setupHint(provider)} />
            ),
          )}
        </PhoneGroup>
      ) : null}
      <NoMatch query={query} empty={providers !== null && visible.length === 0} />
    </PhonePage>
  )
}

/**
 * Paste a key: one field, Save in the title bar, and the keyboard's Go saves too. A new provider goes back to
 * Models (`after` 2: past the list it was picked from); a replaced key goes back to its provider.
 */
function KeyPage({ providerId, after }: { providerId: string; after: number }) {
  const nav = usePhoneSheetNav()
  const { providers, changed } = useProviders()
  const provider = providers?.find((item) => item.id === providerId)
  const { key, setKey, busy, error, save } = useSaveKey(provider, async () => {
    await changed()
    nav.back(after)
  })

  if (!providers) return <PhonePage>{null}</PhonePage>
  if (!provider) return <Gone />

  function submit(event: FormEvent) {
    event.preventDefault()
    void save()
  }

  return (
    <PhonePage>
      <PhoneBarSlot>
        <PhoneBarAction form="provider-key" disabled={busy || !key.trim()}>
          {busy ? 'Saving…' : 'Save'}
        </PhoneBarAction>
      </PhoneBarSlot>
      <form id="provider-key" onSubmit={submit}>
        <PhoneGroup title={`${provider.name} API Key`} footer={<KeysNote />}>
          <PhoneWideFieldRow
            type="password"
            value={key}
            autoFocus
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            placeholder="Paste the key"
            aria-label={`${provider.name} API key`}
            className="font-mono placeholder:font-sans"
            onChange={(event) => setKey(event.target.value)}
          />
        </PhoneGroup>
      </form>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
    </PhonePage>
  )
}

function Gone() {
  return (
    <PhonePage>
      <p className="py-10 text-center text-subhead text-muted-foreground">This provider is no longer available.</p>
    </PhonePage>
  )
}

function NoMatch({ query, empty }: { query: string; empty: boolean }) {
  if (!empty) return null
  return (
    <p className="py-10 text-center text-subhead text-muted-foreground">
      {query.trim() ? `No results for “${query.trim()}”.` : 'Nothing here yet.'}
    </p>
  )
}

function filterModels(models: ModelOption[], query: string) {
  const needle = query.trim().toLowerCase()
  return needle ? models.filter((model) => `${model.name} ${model.id}`.toLowerCase().includes(needle)) : models
}

function byProvider(models: ModelOption[]): [string, ModelOption[]][] {
  const groups = new Map<string, ModelOption[]>()
  for (const model of models) groups.set(model.provider, [...(groups.get(model.provider) ?? []), model])
  return [...groups]
}
