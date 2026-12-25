import { useState, type FormEvent, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Search } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import { useAuth } from '@/state/auth-context'
import { useTerminals } from '@/state/terminal-context'
import type { ModelOption, Provider } from '@/types'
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
  const { providers, error, changed } = useProviders()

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

      <VideoModel />

      <EnabledModels />
    </>
  )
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
                <div className="text-[12px] leading-[18px] text-muted-foreground">{setupHint(provider)}</div>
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

/** Paste a key and save it. */
function KeyForm({
  provider,
  onCancel,
  onSaved,
}: {
  provider: Provider
  onCancel: () => void
  onSaved: () => Promise<void>
}) {
  const { key, setKey, busy, error, save } = useSaveKey(provider, onSaved)

  function submit(event: FormEvent) {
    event.preventDefault()
    void save()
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
          onChange={(event) => setKey(event.target.value)}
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

const AUTOMATIC = 'automatic'

/** Which model watches videos for the agent. */
export function VideoModel() {
  const { videoModels, activeName, choose, error } = useVideoModels()
  if (!videoModels) return null
  const none = videoModels.models.length === 0
  const label = videoModels.chosen ? activeName : activeName ? `Automatic · ${activeName}` : 'Automatic'

  return (
    <SettingsGroup title="Video">
      <SettingsRow label="Video model" hint={none ? NO_VIDEO_MODEL_HINT : VIDEO_MODEL_HINT}>
        {none ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger render={<RowButton className="max-w-full" aria-label={`Video model: ${label}`} />}>
              <span className="truncate">{label}</span>
              <ChevronDown aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuRadioGroup
                value={videoModels.chosen ?? AUTOMATIC}
                onValueChange={(value: string) => void choose(value === AUTOMATIC ? null : value)}
              >
                <DropdownMenuRadioItem value={AUTOMATIC}>Automatic</DropdownMenuRadioItem>
                {videoModels.models.map((model) => (
                  <DropdownMenuRadioItem key={model.id} value={model.id}>
                    <span className="min-w-0 truncate" title={model.id}>
                      {model.name}
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </SettingsRow>
      {error ? (
        <p role="alert" className="py-2.5 text-[12px] text-destructive">
          {error}
        </p>
      ) : null}
    </SettingsGroup>
  )
}

/** Which models the composer offers, and pi's default. */
function EnabledModels() {
  const { allModels, defaultModel, modelsLoaded, enabledOf, enabledCount, save, enableAll, makeDefault, error } =
    useEnabledModels()
  const [query, setQuery] = useState('')

  const needle = query.trim().toLowerCase()
  const visible = needle
    ? allModels.filter((model) => `${model.name} ${model.id}`.toLowerCase().includes(needle))
    : allModels
  const providers = [...new Set(visible.map((model) => model.provider))]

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
