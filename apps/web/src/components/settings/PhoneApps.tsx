import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ExternalLink, ShieldAlert } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { AgentPluginPreviewBody } from '@/components/plugins/AddAgentPlugin'
import { AgentPluginDetail } from '@/components/plugins/AgentPluginDetail'
import { useMcpSignIn } from '@/components/plugins/mcp-sign-in-data'
import {
  PhoneBarAction,
  PhoneButtonRow,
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
import { Spinner } from '@/components/ui/spinner'
import { navigate } from '@/hooks/use-hash-route'
import { cn } from '@/lib/utils'
import { useSettingsSheet } from '@/state/settings-sheet'
import type { AgentPluginPreview, Connector, ConnectorPluginServer } from '@/types'
import { AppIcon } from './AppIcon'
import { contentsLine } from './app-detail'
import { AppDetailHeader, ServersGroup } from './app-detail-parts'
import {
  connectorActionLabel,
  filterConnectors,
  findConnector,
  groupConnectors,
  urlWithKey,
  useApps,
} from './apps-data'
import { PhoneBarSlot } from './PhoneBarSlot'
import { usePhoneSheetNav } from './phone-sheet-nav'

/**
 * Settings → Apps on a phone (DESIGN.md → Phone → Apps): one list of apps to connect, inside the Settings sheet.
 * A row opens the app; Connect writes it, and a page of its own asks for a token, a sign-in, or a plugin source.
 */
export function PhoneApps({ subpath }: { subpath: string }) {
  const apps = useApps()
  const setNotice = apps.setNotice
  useEffect(() => () => setNotice(null), [setNotice])
  const [page, key] = subpath.split('/')
  if (page === 'sign-in' && key) return <SignInPage itemKey={decodeURIComponent(key)} apps={apps} />
  if (page === 'token' && key) return <SecretPage itemKey={decodeURIComponent(key)} apps={apps} />
  if (page === 'plugin' && key) return <PluginPage name={decodeURIComponent(key)} onChanged={() => apps.reload()} />
  if (page === 'add') return <AddPluginPage source={key ? decodeURIComponent(key) : ''} apps={apps} />
  if (page) return <AppDetail itemKey={decodeURIComponent(page)} apps={apps} />
  return <AppsHome apps={apps} />
}

type Apps = ReturnType<typeof useApps>

function AppsHome({ apps }: { apps: Apps }) {
  const nav = usePhoneSheetNav()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const shown = filterConnectors(apps.items, { query, category })
  const groups = groupConnectors(shown)
  const chips = [
    { id: 'all', label: 'All' },
    { id: 'connected', label: 'Connected', count: apps.connectedCount },
    ...apps.categories,
  ]

  return (
    <div
      className="px-sheet pb-10"
      onTouchMove={() => {
        const active = document.activeElement
        if (active instanceof HTMLInputElement && active.type === 'search') active.blur()
      }}
    >
      <PhoneSearchField value={query} onChange={setQuery} placeholder="Search apps" label="Search apps" />
      {!query.trim() ? (
        <div className="-mx-sheet mt-3 flex gap-2 overflow-x-auto px-sheet pb-1 [scrollbar-width:none]">
          {chips.map((chip) => (
            <Chip
              key={chip.id}
              selected={category === chip.id}
              label={chip.label}
              count={'count' in chip ? chip.count : undefined}
              onClick={() => setCategory(chip.id)}
            />
          ))}
        </div>
      ) : null}

      {apps.notice ? <PhoneFormNote tone="success">{apps.notice}</PhoneFormNote> : null}

      {!apps.loaded && apps.error ? (
        <>
          <PhoneFormNote tone="error">{apps.error}</PhoneFormNote>
          <PhoneGroup>
            <PhoneButtonRow tone="action" onClick={() => apps.reload(true)}>
              Try Again
            </PhoneButtonRow>
          </PhoneGroup>
        </>
      ) : !apps.loaded ? (
        <p className="flex items-center gap-2 px-4 pt-6 text-subhead text-muted-foreground">
          <Spinner className="size-4" /> Loading apps…
        </p>
      ) : (
        <>
          {apps.error ? <PhoneFormNote tone="error">{apps.error}</PhoneFormNote> : null}
          {shown.length === 0 && !apps.error ? (
            <p className="px-4 pt-8 text-center text-subhead text-muted-foreground">No apps match.</p>
          ) : (
            <>
              <AppGroup title="Recommended" items={groups.recommended} apps={apps} />
              <AppGroup title="Installed" items={groups.installed} apps={apps} />
              <AppGroup title="Your Servers" items={groups.servers} apps={apps} />
            </>
          )}
        </>
      )}

      <PhoneGroup>
        <PhoneNavRow title="Add from Git or Folder…" onClick={() => nav.push('add', 'Add Plugin')} />
        <PhoneNavRow title="More in Plugins" onClick={() => leaveToPlugins(nav)} />
      </PhoneGroup>
    </div>
  )
}

function Chip({
  selected,
  label,
  count,
  onClick,
}: {
  selected: boolean
  label: string
  count?: number
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cn(
        'relative flex h-9 shrink-0 items-center rounded-full px-3.5 text-subhead transition-colors select-none before:absolute before:-inset-y-1 before:inset-x-0',
        selected ? 'bg-foreground text-background' : 'bg-control-fill text-foreground',
      )}
    >
      {label}
      {count !== undefined ? (
        <span className={cn('ml-1.5 tabular-nums', selected ? 'text-background/70' : 'text-muted-foreground')}>
          {count}
        </span>
      ) : null}
    </button>
  )
}

function AppGroup({ title, items, apps }: { title: string; items: Connector[]; apps: Apps }) {
  if (items.length === 0) return null
  return (
    <PhoneGroup title={title}>
      {items.map((item) => (
        <AppRow key={item.id} item={item} apps={apps} />
      ))}
    </PhoneGroup>
  )
}

function AppRow({ item, apps }: { item: Connector; apps: Apps }) {
  const nav = usePhoneSheetNav()
  const busy = apps.busyId === item.id
  return (
    <li className="group">
      <div className="flex min-w-0 flex-1 items-stretch pl-4">
        <button
          type="button"
          onClick={() => openItem(nav, item)}
          className="flex min-w-0 flex-1 items-stretch gap-3 text-left transition-colors select-none active:bg-foreground/12 active:duration-0"
        >
          <span className="flex shrink-0 items-center py-2.5">
            <AppIcon icon={item.icon} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col justify-center border-b border-border-subtle py-2.5 group-last:border-b-0">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-body">{item.name}</span>
              {item.plugin?.hasHooks ? (
                <ShieldAlert className="size-3.5 shrink-0 text-faint" aria-label="Runs hooks on this host" />
              ) : null}
            </span>
            {item.description ? (
              <span className="line-clamp-2 text-footnote text-muted-foreground">{item.description}</span>
            ) : null}
            {item.publisher ? <span className="truncate text-footnote text-faint">{item.publisher}</span> : null}
            {item.error ? <span className="text-footnote text-destructive">{item.error}</span> : null}
          </span>
        </button>
        <span className="flex shrink-0 items-center border-b border-border-subtle pr-4 group-last:border-b-0">
          <ConnectButton item={item} busy={busy} onClick={() => void connect(nav, apps, item)} />
        </span>
      </div>
    </li>
  )
}

function ConnectButton({ item, busy, onClick }: { item: Connector; busy: boolean; onClick: () => void }) {
  const label = connectorActionLabel(item.state)
  const quiet = item.state === 'connected' || item.state === 'disabled' || item.state === 'checking'
  return (
    <button
      type="button"
      aria-label={`${label} ${item.name}`}
      disabled={busy}
      onClick={(event) => {
        event.stopPropagation()
        onClick()
      }}
      className={cn(
        'relative ml-2 inline-flex h-8 min-w-20 items-center justify-center rounded-full px-3 text-subhead transition-colors select-none before:absolute before:-inset-y-1.5 before:inset-x-0 active:duration-0',
        quiet ? 'text-muted-foreground' : 'bg-control-fill text-foreground active:bg-foreground/12',
        item.state === 'pending-approval' && 'text-warning-strong',
      )}
    >
      {busy ? <Spinner className="size-4" /> : label}
      {item.state === 'needs-auth' ? (
        <span aria-hidden="true" className="ml-1.5 size-1.5 rounded-full bg-destructive" />
      ) : null}
    </button>
  )
}

function AppDetail({ itemKey, apps }: { itemKey: string; apps: Apps }) {
  const nav = usePhoneSheetNav()
  const item = findConnector(apps.items, itemKey)
  const [confirmAction, setConfirmAction] = useState<'remove' | 'sign-out' | null>(null)
  if (!item) {
    return apps.loaded ? (
      <PhonePage>
        <PhoneFormNote tone="error">That app is not on this host.</PhoneFormNote>
      </PhonePage>
    ) : null
  }
  if (item.kind === 'plugin-installed' && item.plugin) {
    return <PluginPage name={item.plugin.name} servers={item.plugin.servers} onChanged={() => apps.reload()} />
  }
  const mcp = item.mcp
  const added = item.state !== 'available'
  const busy = apps.busyId === item.id
  return (
    <PhonePage>
      <AppDetailHeader
        icon={item.icon}
        name={item.name}
        publisher={item.publisher}
        description={item.description}
        contents={mcp ? contentsLine({ mcpServers: 1, skills: 0, hooks: 0 }) : null}
      />
      {item.error ? <PhoneFormNote tone="error">{item.error}</PhoneFormNote> : null}

      {mcp && !added ? (
        <PhoneGroup footer={connectFooter(mcp.auth, item.name)}>
          <PhoneButtonRow tone="action" disabled={busy} onClick={() => void connect(nav, apps, item)}>
            {busy ? 'Connecting…' : 'Connect'}
          </PhoneButtonRow>
        </PhoneGroup>
      ) : null}

      {item.kind === 'plugin-featured' && item.plugin?.source ? (
        <PhoneGroup footer={item.plugin.source}>
          <PhoneButtonRow
            tone="action"
            onClick={() => nav.push(`add/${encodeURIComponent(item.plugin!.source!)}`, `Install ${item.name}`)}
          >
            Install
          </PhoneButtonRow>
        </PhoneGroup>
      ) : null}

      {mcp && added && mcp.auth === 'oauth' ? (
        <PhoneGroup title="Account">
          <PhoneInfoRow title={item.state === 'needs-auth' ? 'Not Signed In' : 'Signed In'} />
          {item.state === 'needs-auth' ? (
            <PhoneButtonRow
              tone="action"
              onClick={() => nav.push(`sign-in/${encodeURIComponent(item.id)}`, `Sign In to ${item.name}`)}
            >
              Sign In
            </PhoneButtonRow>
          ) : (
            <PhoneButtonRow tone="destructive" onClick={() => setConfirmAction('sign-out')}>
              Sign Out
            </PhoneButtonRow>
          )}
        </PhoneGroup>
      ) : null}

      {mcp && added && (mcp.auth === 'token' || mcp.auth === 'key') ? (
        <PhoneGroup title="Account" footer="Stored on this host. It is never shown again.">
          <PhoneNavRow
            title={mcp.auth === 'token' ? 'Replace Token' : 'Replace Key'}
            onClick={() =>
              nav.push(`token/${encodeURIComponent(item.id)}`, mcp.auth === 'token' ? 'Add Token' : 'Add Key')
            }
          />
        </PhoneGroup>
      ) : null}

      {mcp && added ? (
        <ServersGroup
          servers={[{ name: mcp.name, state: item.state, error: null, tools: mcp.tools, where: mcp.url }]}
          footer="Tools that only read run without asking. The rest follow the chat's permissions."
        />
      ) : null}

      {mcp && added ? (
        <PhoneGroup label="Use">
          <PhoneSwitchRow
            title="Turn On"
            checked={item.state !== 'disabled'}
            disabled={busy}
            onChange={(checked) => void apps.setEnabled(item, checked)}
          />
        </PhoneGroup>
      ) : null}

      {mcp && added ? (
        <PhoneGroup>
          <PhoneButtonRow tone="destructive" onClick={() => setConfirmAction('remove')}>
            Remove
          </PhoneButtonRow>
        </PhoneGroup>
      ) : null}

      <PhoneConfirmSheet
        open={confirmAction === 'sign-out'}
        onOpenChange={(open) => (!open ? setConfirmAction(null) : undefined)}
        message={`Sign out of ${item.name}? Stored credentials will be removed from this host.`}
        action="Sign Out"
        busy={busy}
        onConfirm={() => {
          void apps.signOut(item).then(() => setConfirmAction(null))
        }}
      />

      <PhoneConfirmSheet
        open={confirmAction === 'remove'}
        onOpenChange={(open) => (!open ? setConfirmAction(null) : undefined)}
        message={`Remove ${item.name}? The agent can no longer use it.`}
        action="Remove"
        busy={busy}
        onConfirm={() => {
          void apps
            .remove(item)
            .then(() => {
              setConfirmAction(null)
              nav.back()
            })
            .catch(() => setConfirmAction(null))
        }}
      />
    </PhonePage>
  )
}

/** What Connect will do, said before it does it. */
function connectFooter(auth: NonNullable<Connector['mcp']>['auth'], name: string) {
  switch (auth) {
    case 'oauth':
      return `Adds the server, then opens ${name} to sign in.`
    case 'token':
      return 'Adds the server with a token you paste next.'
    case 'key':
      return 'Adds the server with an API key you paste next.'
    case 'none':
      return 'Adds the server. It needs no account.'
  }
}

function SignInPage({ itemKey, apps }: { itemKey: string; apps: Apps }) {
  const item = findConnector(apps.items, itemKey)
  // A link can open this page before the list is in; the sign-in starts once there is a server to sign in to.
  if (!item?.mcp) {
    return (
      <PhonePage>
        {apps.loaded ? (
          <PhoneFormNote tone="error">That app is not on this host.</PhoneFormNote>
        ) : (
          <p className="flex items-center gap-2 px-4 pt-4 text-subhead text-muted-foreground">
            <Spinner className="size-4" /> Loading…
          </p>
        )}
      </PhonePage>
    )
  }
  return <SignInFlow item={item} serverName={item.mcp.name} apps={apps} />
}

function SignInFlow({ item, serverName, apps }: { item: Connector; serverName: string; apps: Apps }) {
  const nav = usePhoneSheetNav()
  const signIn = useMcpSignIn(serverName, null, {
    onDone: () => {
      apps.setNotice(`Connected to ${item.name}.`)
      apps.reload(true)
      // Opened by a link (the composer's Connect), the page is the sheet's only one: show Apps with the notice
      // rather than going back to the Settings list. Pushed from Apps, it goes back there.
      if (useSettingsSheet.getState().stack.length <= 1) useSettingsSheet.getState().setPage('section:apps')
      else nav.back()
    },
  })
  const { phase } = signIn

  function submit(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation()
    void signIn.paste()
  }

  // Through a hub the provider's redirect finishes the sign-in: nothing to paste, no Finish.
  const pastes = !(phase.kind === 'waiting' && phase.mode === 'callback')

  return (
    <form id="mcp-sign-in" onSubmit={submit}>
      {pastes ? (
        <PhoneBarSlot>
          <PhoneBarAction
            form="mcp-sign-in"
            disabled={phase.kind !== 'waiting' || signIn.busy || !signIn.pasted.trim()}
          >
            Finish
          </PhoneBarAction>
        </PhoneBarSlot>
      ) : null}
      <PhonePage>
        {phase.kind === 'starting' ? (
          <p className="flex items-center gap-2 px-4 pt-4 text-subhead text-muted-foreground">
            <Spinner className="size-4" /> Asking {item.name} what it needs…
          </p>
        ) : phase.kind === 'failed' ? (
          <>
            <PhoneFormNote tone="error">{phase.message}</PhoneFormNote>
            <PhoneGroup>
              <PhoneButtonRow tone="action" onClick={() => void signIn.retry()}>
                Try Again
              </PhoneButtonRow>
            </PhoneGroup>
          </>
        ) : phase.kind === 'waiting' && phase.mode === 'callback' ? (
          <>
            <PhoneGroup footer={`Approve access on ${item.name}, then come back to this tab. It finishes on its own.`}>
              <PhoneButtonRow
                tone="action"
                onClick={() => window.open(phase.authorizationUrl, '_blank', 'noopener,noreferrer')}
              >
                Open {item.name}
              </PhoneButtonRow>
            </PhoneGroup>
            <p className="flex items-center gap-2 px-8 text-footnote text-muted-foreground" role="status">
              <Spinner className="size-3.5" /> Waiting for {item.name}…
            </p>
          </>
        ) : phase.kind === 'waiting' ? (
          <>
            <PhoneGroup
              footer={`Approve access on ${item.name}. If this browser runs on the host, you come back here on your own.`}
            >
              <PhoneButtonRow
                tone="action"
                onClick={() => window.open(phase.authorizationUrl, '_blank', 'noopener,noreferrer')}
              >
                Open {item.name}
              </PhoneButtonRow>
            </PhoneGroup>
            <PhoneGroup
              title="Paste the Address"
              footer="After approving, the page may fail to load. Copy its address and paste it here."
            >
              <PhoneWideFieldRow
                value={signIn.pasted}
                onChange={(event) => signIn.setPasted(event.target.value)}
                placeholder={phase.redirectUrl}
                type="url"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="done"
                autoFocus
                className="font-mono"
              />
            </PhoneGroup>
            {signIn.error ? <PhoneFormNote tone="error">{signIn.error}</PhoneFormNote> : null}
          </>
        ) : null}
      </PhonePage>
    </form>
  )
}

function SecretPage({ itemKey, apps }: { itemKey: string; apps: Apps }) {
  const nav = usePhoneSheetNav()
  const item = findConnector(apps.items, itemKey)
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const mcp = item?.mcp
  if (!item || !mcp || (mcp.auth !== 'token' && mcp.auth !== 'key')) return null
  const app = item
  const server = mcp
  const isToken = server.auth === 'token'

  async function submit(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation()
    if (!value.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const secret = value.trim()
      const config =
        isToken && server.tokenHeader
          ? { url: server.url, headers: { [server.tokenHeader]: `${server.tokenPrefix ?? ''}${secret}` } }
          : server.keyParam && server.url
            ? { url: urlWithKey(server.url, server.keyParam, secret) }
            : null
      if (!config) return
      await apps.saveServer(app, config)
      apps.setNotice(`Connected to ${app.name}.`)
      nav.back()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not save that.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form id="app-secret" onSubmit={(event) => void submit(event)}>
      <PhoneBarSlot>
        <PhoneBarAction form="app-secret" disabled={busy || !value.trim()}>
          {busy ? 'Connecting…' : 'Connect'}
        </PhoneBarAction>
      </PhoneBarSlot>
      <PhonePage>
        <PhoneGroup title={isToken ? 'Token' : 'API Key'} footer={mcp.hint ?? undefined}>
          <PhoneWideFieldRow
            type="password"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder={isToken ? 'Paste the token' : 'Paste the key'}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            autoFocus
            className="font-mono"
          />
        </PhoneGroup>
        {isToken ? (
          <p className="px-4 pt-2 text-footnote text-muted-foreground">
            <a
              href="https://github.com/settings/personal-access-tokens/new"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-accent-blue"
            >
              Create a token <ExternalLink className="size-3.5" aria-hidden="true" />
            </a>
          </p>
        ) : null}
        {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
      </PhonePage>
    </form>
  )
}

function PluginPage({
  name,
  servers,
  onChanged,
}: {
  name: string
  servers?: ConnectorPluginServer[]
  onChanged: () => void
}) {
  const nav = usePhoneSheetNav()
  return (
    <AgentPluginDetail
      name={name}
      phone
      servers={servers}
      onChanged={onChanged}
      onUninstalled={() => {
        onChanged()
        nav.back()
      }}
    />
  )
}

function AddPluginPage({ source: initial, apps }: { source: string; apps: Apps }) {
  const nav = usePhoneSheetNav()
  const [source, setSource] = useState(initial)
  const [preview, setPreview] = useState<AgentPluginPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'preview' | 'install' | null>(null)
  const started = useRef(false)

  async function previewOf(value: string) {
    if (!value.trim()) return
    setBusy('preview')
    setError(null)
    try {
      setPreview(await api.previewAgentPlugin(value.trim()))
    } catch (reason) {
      setError(errorMessage(reason, 'Could not load that plugin.'))
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    if (!initial || started.current) return
    started.current = true
    void previewOf(initial)
    // The featured source is fixed for this page; typing a different one previews from the field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial])

  async function install() {
    if (!preview?.ok || preview.alreadyInstalled || busy) return
    setBusy('install')
    setError(null)
    try {
      const result = await api.installAgentPlugin(preview.previewId)
      apps.setNotice(`Installed ${result.plugin.displayName ?? result.plugin.name}.`)
      apps.reload()
      nav.back()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not install this plugin.'))
    } finally {
      setBusy(null)
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation()
    if (preview?.ok && !preview.alreadyInstalled) void install()
    else void previewOf(source)
  }

  const canInstall = Boolean(preview?.ok && !preview?.alreadyInstalled && busy !== 'install')
  return (
    <form id="add-plugin" onSubmit={submit}>
      <PhoneBarSlot>
        <PhoneBarAction form="add-plugin" disabled={busy !== null || (preview ? !canInstall : !source.trim())}>
          {busy === 'install' ? 'Installing…' : preview ? 'Install' : 'Preview'}
        </PhoneBarAction>
      </PhoneBarSlot>
      <PhonePage>
        {initial ? null : (
          <PhoneGroup title="Source" footer="A Git URL, github:owner/repo, or a folder on this host.">
            <PhoneWideFieldRow
              value={source}
              onChange={(event) => {
                setSource(event.target.value)
                setPreview(null)
              }}
              placeholder="github:owner/repo"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              autoFocus
              className="font-mono"
            />
          </PhoneGroup>
        )}
        {busy === 'preview' ? (
          <p className="flex items-center gap-2 px-4 pt-4 text-subhead text-muted-foreground">
            <Spinner className="size-4" /> Checking…
          </p>
        ) : null}
        {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
        {preview ? (
          <div className="pt-4">
            <AgentPluginPreviewBody preview={preview} />
          </div>
        ) : null}
      </PhonePage>
    </form>
  )
}

/** Opens the app's page. An MCP server that still needs a sign-in opens that page directly. */
function openItem(nav: ReturnType<typeof usePhoneSheetNav>, item: Connector) {
  if (item.mcp && item.state === 'needs-auth' && item.mcp.auth === 'oauth') {
    nav.push(`sign-in/${encodeURIComponent(item.id)}`, `Sign In to ${item.name}`)
    return
  }
  nav.push(encodeURIComponent(item.id), item.name)
}

/** Connect from the row. A one-click server writes at once; the rest open their page. */
async function connect(nav: ReturnType<typeof usePhoneSheetNav>, apps: Apps, item: Connector) {
  if (item.plugin) {
    if (item.kind === 'plugin-featured' && item.plugin.source) {
      nav.push(`add/${encodeURIComponent(item.plugin.source)}`, `Install ${item.name}`)
    } else {
      nav.push(encodeURIComponent(item.id), item.name)
    }
    return
  }
  const mcp = item.mcp
  if (!mcp) return
  if (item.state === 'available' && mcp.auth === 'none' && mcp.url) {
    await apps.saveServer(item, { url: mcp.url })
    apps.setNotice(`Connected to ${item.name}.`)
    return
  }
  if (mcp.auth === 'oauth' && (item.state === 'available' || item.state === 'needs-auth')) {
    if (item.state === 'available' && mcp.url) {
      try {
        await apps.saveServer(item, { url: mcp.url })
      } catch {
        return
      }
    }
    nav.push(`sign-in/${encodeURIComponent(item.id)}`, `Sign In to ${item.name}`)
    return
  }
  if ((mcp.auth === 'token' || mcp.auth === 'key') && (item.state === 'available' || item.state === 'failed')) {
    nav.push(`token/${encodeURIComponent(item.id)}`, mcp.auth === 'token' ? 'Add Token' : 'Add Key')
    return
  }
  openItem(nav, item)
}

/** Closes Settings, then opens Plugins, so the sheet's history goes before the new page. */
function leaveToPlugins(nav: ReturnType<typeof usePhoneSheetNav>) {
  const depth = sheetDepth()
  const go = () => navigate('/plugins/agent')
  if (depth === 0) {
    nav.back()
    go()
    return
  }
  let done = false
  const finish = () => {
    if (done) return
    done = true
    window.removeEventListener('popstate', finish)
    window.clearTimeout(timer)
    go()
  }
  window.addEventListener('popstate', finish)
  const timer = window.setTimeout(finish, 400)
  history.go(-depth)
}

function sheetDepth() {
  const value = (history.state as Record<string, unknown> | null)?.settingsSheet
  return typeof value === 'number' ? value : 0
}
