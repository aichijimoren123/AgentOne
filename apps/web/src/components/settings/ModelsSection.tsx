import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { useAuth } from '@/state/auth-context'
import { useTerminals } from '@/state/terminal-context'
import { useChat } from '@/state/chat-context'
import { useServerEvents } from '@/state/events-context'
import type { ModelOption, Provider } from '@/types'
import { Mono, RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

const code = 'rounded bg-muted px-1 py-px font-mono text-[11.5px]'

/**
 * Where models come from (providers and their keys) and which ones the composer offers.
 * Everything here is stored by pi and shared with the `pi` command line.
 */
export function ModelsSection() {
  const { me } = useAuth()
  const { hub, current, profile } = useTerminals()
  const agentDir = hub ? profile?.agentDir : me?.agentDir
  const { refreshModels } = useChat()
  const [providers, setProviders] = useState<Provider[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadProviders = useCallback(() => {
    api
      .listProviders()
      .then((list) => {
        setProviders(list)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load providers.')))
  }, [])

  useEffect(loadProviders, [loadProviders])
  useServerEvents((event) => {
    if (event.type === 'models' || event.type === 'hello') loadProviders()
  })

  const changed = useCallback(async () => {
    loadProviders()
    await refreshModels()
  }, [loadProviders, refreshModels])

  const configured = providers?.filter((provider) => provider.configured) ?? []
  const unconfigured = providers?.filter((provider) => !provider.configured) ?? []

  return (
    <>
      <SettingsGroup
        title="Providers"
        footer={
          <>
            Keys are saved on {hub ? (current?.label ?? 'the terminal') : 'the server machine'} in{' '}
            <Mono>{agentDir ? `${agentDir}/auth.json` : 'auth.json'}</Mono> and used by the pi command line too. They
            are never shown again after saving.
          </>
        }
      >
        {providers === null && !error ? <SettingsRow label="Loading…" /> : null}
        {providers !== null && configured.length === 0 ? (
          <SettingsRow label="No providers yet" hint="Add an API key below to start chatting." />
        ) : null}
        {configured.map((provider) => (
          <ConfiguredProvider key={provider.id} provider={provider} onChanged={changed} />
        ))}
        {error ? <SettingsRow label={<span className="text-destructive">{error}</span>} /> : null}
      </SettingsGroup>

      {providers ? <AddProvider providers={unconfigured} onChanged={changed} /> : null}

      <EnabledModels />
    </>
  )
}

function sourceHint(provider: Provider) {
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

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

function ConfiguredProvider({ provider, onChanged }: { provider: Provider; onChanged: () => Promise<void> }) {
  const [mode, setMode] = useState<'idle' | 'replace' | 'remove'>('idle')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stored = provider.source === 'stored'

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      await api.removeProviderKey(provider.id)
      await onChanged()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not remove it.'))
      setBusy(false)
    }
  }

  return (
    <div className="py-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-6">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[13px] leading-5">
            <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-success" />
            {provider.name}
          </div>
          <div className="mt-0.5 pl-3.5 text-[12px] leading-[18px] text-muted-foreground">
            {sourceHint(provider)} · {plural(provider.modelCount, 'model')}
          </div>
        </div>
        {stored && mode === 'idle' ? (
          <div className="flex gap-2 sm:justify-end">
            {provider.oauthSignedIn ? null : <RowButton onClick={() => setMode('replace')}>Replace key</RowButton>}
            <RowButton onClick={() => setMode('remove')}>{provider.oauthSignedIn ? 'Sign out' : 'Remove'}</RowButton>
          </div>
        ) : null}
        {mode === 'remove' ? (
          <div className="flex items-center gap-2 sm:justify-end">
            <RowButton disabled={busy} onClick={() => setMode('idle')}>
              Cancel
            </RowButton>
            <RowButton
              className="border-destructive/30 text-destructive hover:bg-destructive-subtle hover:text-destructive"
              disabled={busy}
              onClick={() => void remove()}
            >
              {busy ? 'Removing…' : provider.oauthSignedIn ? 'Sign out' : 'Remove key'}
            </RowButton>
          </div>
        ) : null}
      </div>
      {mode === 'replace' ? (
        <KeyForm
          provider={provider}
          onCancel={() => setMode('idle')}
          onSaved={async () => {
            setMode('idle')
            await onChanged()
          }}
        />
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 pl-3.5 text-[12px] text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

function AddProvider({ providers, onChanged }: { providers: Provider[]; onChanged: () => Promise<void> }) {
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<string | null>(null)

  const needle = query.trim().toLowerCase()
  const visible = needle
    ? providers.filter((provider) => `${provider.name} ${provider.id}`.toLowerCase().includes(needle))
    : providers

  if (providers.length === 0) return null

  return (
    <SettingsGroup
      title="Add a provider"
      footer={
        <>
          Providers that only sign in (subscriptions such as Claude Pro or ChatGPT) are set up from the pi command line
          for now: run <code className={code}>pi</code> on the server machine, then <code className={code}>/login</code>
          .
        </>
      }
    >
      <SearchRow value={query} onChange={setQuery} placeholder="Search providers" />
      <div className="max-h-[360px] divide-y divide-border-subtle overflow-y-auto">
        {visible.map((provider) => (
          <div key={provider.id} className="py-2.5">
            <div className="flex items-center gap-4">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] leading-5">{provider.name}</div>
                <div className="text-[12px] leading-[18px] text-muted-foreground">
                  {provider.acceptsApiKey
                    ? provider.oauthName
                      ? `API key, or sign in with pi · ${plural(provider.modelCount, 'model')}`
                      : `API key · ${plural(provider.modelCount, 'model')}`
                    : `Sign in with pi · ${plural(provider.modelCount, 'model')}`}
                </div>
              </div>
              {provider.acceptsApiKey && editing !== provider.id ? (
                <RowButton onClick={() => setEditing(provider.id)}>Add key</RowButton>
              ) : null}
            </div>
            {editing === provider.id ? (
              <KeyForm
                provider={provider}
                onCancel={() => setEditing(null)}
                onSaved={async () => {
                  setEditing(null)
                  setQuery('')
                  await onChanged()
                }}
              />
            ) : null}
          </div>
        ))}
        {visible.length === 0 ? (
          <p className="py-4 text-[12px] text-muted-foreground">No providers match “{query.trim()}”.</p>
        ) : null}
      </div>
    </SettingsGroup>
  )
}

/** Paste a key and save it. From another device the save asks for the terminal code first. */
function KeyForm({
  provider,
  onCancel,
  onSaved,
}: {
  provider: Provider
  onCancel: () => void
  onSaved: () => Promise<void>
}) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!key.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      await api.saveProviderKey(provider.id, key.trim())
      setKey('')
      await onSaved()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not save the key.'))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="mt-2.5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Input
          type="password"
          value={key}
          autoFocus
          autoComplete="off"
          spellCheck={false}
          placeholder={`${provider.name} API key`}
          aria-label={`${provider.name} API key`}
          className="h-8 min-w-0 flex-1 bg-card font-mono placeholder:font-sans md:text-[12.5px]"
          onChange={(event) => {
            setKey(event.target.value)
            if (error) setError(null)
          }}
        />
        <div className="flex gap-2">
          <RowButton disabled={busy} onClick={onCancel}>
            Cancel
          </RowButton>
          <RowButton
            type="submit"
            disabled={busy || !key.trim()}
            className="border-transparent bg-foreground text-background hover:bg-foreground/85 hover:text-background"
          >
            {busy ? 'Saving…' : 'Save'}
          </RowButton>
        </div>
      </div>
      {error ? (
        <p role="alert" className="mt-1.5 text-[12px] text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  )
}

/** Which models the composer offers, and pi's default. */
function EnabledModels() {
  const { allModels, defaultModel, modelsLoaded, refreshModels, setModel } = useChat()
  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<Record<string, boolean>>({})

  const enabledOf = (model: ModelOption) => pending[model.id] ?? model.enabled
  const needle = query.trim().toLowerCase()
  const visible = needle
    ? allModels.filter((model) => `${model.name} ${model.id}`.toLowerCase().includes(needle))
    : allModels
  const providers = [...new Set(visible.map((model) => model.provider))]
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
    } catch (reason) {
      setError(errorMessage(reason, 'Could not set the default model.'))
    }
  }

  if (!modelsLoaded || allModels.length === 0) return null

  return (
    <SettingsGroup
      title="Models"
      footer={
        <>
          The composer offers enabled models; new chats start with the default. Stored as{' '}
          <code className={code}>enabledModels</code> and <code className={code}>defaultModel</code> in pi&rsquo;s
          settings.
        </>
      }
    >
      <div className="flex items-center gap-3 py-2.5">
        <span className="min-w-0 flex-1 text-[12px] text-muted-foreground">
          {enabledCount === allModels.length
            ? `All ${allModels.length} enabled`
            : `${enabledCount} of ${allModels.length} enabled`}
        </span>
        {enabledCount === allModels.length ? null : <RowButton onClick={() => void enableAll()}>Enable all</RowButton>}
      </div>
      {allModels.length > 8 ? <SearchRow value={query} onChange={setQuery} placeholder="Search models" /> : null}
      {providers.map((provider) => {
        const list = visible.filter((model) => model.provider === provider)
        const on = list.filter(enabledOf).length
        return (
          <Collapsible
            key={`${provider}:${needle ? 'search' : 'browse'}`}
            defaultOpen={Boolean(needle) || providers.length === 1}
          >
            <div className="flex items-center gap-2 py-2.5">
              <CollapsibleTrigger className="group/trigger flex min-w-0 flex-1 items-center gap-2 text-left select-none">
                <ChevronRight
                  className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[panel-open]/trigger:rotate-90"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate text-[13px]">{provider}</span>
                <span className="shrink-0 text-[12px] text-muted-foreground">
                  {on}/{list.length}
                </span>
              </CollapsibleTrigger>
              <Switch
                aria-label={`Enable every ${provider} model`}
                checked={on === list.length}
                onCheckedChange={(checked) => void save(Object.fromEntries(list.map((model) => [model.id, checked])))}
              />
            </div>
            <CollapsibleContent>
              <ul className="pb-2 pl-5.5">
                {list.map((model) => (
                  <ModelRow
                    key={model.id}
                    model={model}
                    enabled={enabledOf(model)}
                    isDefault={model.id === defaultModel}
                    onToggle={(checked) => void save({ [model.id]: checked })}
                    onMakeDefault={() => void makeDefault(model.id)}
                  />
                ))}
              </ul>
            </CollapsibleContent>
          </Collapsible>
        )
      })}
      {visible.length === 0 ? (
        <p className="py-4 text-[12px] text-muted-foreground">No models match “{query.trim()}”.</p>
      ) : null}
      {error ? (
        <p role="alert" className="py-2.5 text-[12px] text-destructive">
          {error}
        </p>
      ) : null}
    </SettingsGroup>
  )
}

function ModelRow({
  model,
  enabled,
  isDefault,
  onToggle,
  onMakeDefault,
}: {
  model: ModelOption
  enabled: boolean
  isDefault: boolean
  onToggle: (checked: boolean) => void
  onMakeDefault: () => void
}) {
  return (
    <li className="group/row flex min-h-8 items-center gap-3 py-0.5">
      <span className={cn('min-w-0 flex-1 truncate text-[13px]', enabled ? undefined : 'text-muted-foreground')}>
        {model.name}
      </span>
      {isDefault ? (
        <Tag>Default</Tag>
      ) : enabled ? (
        <button
          type="button"
          onClick={onMakeDefault}
          className="shrink-0 rounded px-1.5 text-[12px] text-muted-foreground opacity-100 transition-opacity hover:text-foreground sm:opacity-0 sm:group-hover/row:opacity-100 sm:focus-visible:opacity-100"
        >
          Make default
        </button>
      ) : null}
      <Switch aria-label={`Enable ${model.name}`} checked={enabled} onCheckedChange={onToggle} />
    </li>
  )
}

function Tag({ children }: { children: ReactNode }) {
  return (
    <Badge variant="secondary" className="shrink-0 font-normal text-muted-foreground">
      {children}
    </Badge>
  )
}

function SearchRow({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
}) {
  return (
    <div className="py-2.5">
      <InputGroup className="h-8 bg-card">
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          type="search"
          value={value}
          placeholder={placeholder}
          aria-label={placeholder}
          className="[&::-webkit-search-cancel-button]:hidden"
          onChange={(event) => onChange(event.target.value)}
        />
      </InputGroup>
    </div>
  )
}
