import { useState, type FormEvent } from 'react'
import { ExternalLink, Search, ShieldAlert } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { AddAgentPlugin } from '@/components/plugins/AddAgentPlugin'
import { AgentPluginDetail } from '@/components/plugins/AgentPluginDetail'
import { McpSignIn } from '@/components/plugins/McpSignIn'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { navigate } from '@/hooks/use-hash-route'
import { cn } from '@/lib/utils'
import type { Connector, ConnectorState } from '@/types'
import { AppIcon } from './AppIcon'
import {
  connectorActionLabel,
  filterConnectors,
  findConnector,
  groupConnectors,
  urlWithKey,
  useApps,
} from './apps-data'

/**
 * Settings → Apps on a computer: the same list the phone shows, as a settings section. Connecting opens the
 * dialog the Plugins page already uses (a sign-in, a token, a plugin preview). A link can name an app
 * (`#/settings/apps/notion`) to open its dialog, or `sign-in/notion` to open it on the sign-in.
 */
export function AppsSection({ subpath = '' }: { subpath?: string }) {
  const apps = useApps()
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [dialog, setDialog] = useState<DialogTarget | null>(() => linkedDialog(subpath))
  // A new link while the section is already showing (the hash changed under it) opens what it names.
  const [linkedFrom, setLinkedFrom] = useState(subpath)
  if (linkedFrom !== subpath) {
    setLinkedFrom(subpath)
    const next = linkedDialog(subpath)
    if (next) setDialog(next)
  }
  const openDialog = (key: string, page?: DialogTarget['page']) => setDialog({ key, page })
  const shown = filterConnectors(apps.items, { query, category })
  const groups = groupConnectors(shown)
  const open = dialog && dialog.key !== 'add' ? findConnector(apps.items, dialog.key) : undefined

  return (
    <div>
      <div className="flex items-center gap-2 px-2">
        <InputGroup className="h-8 flex-1 bg-card">
          <InputGroupAddon>
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={query}
            placeholder="Search apps"
            aria-label="Search apps"
            className="[&::-webkit-search-cancel-button]:hidden"
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
        <Button
          variant={category === 'connected' ? 'default' : 'outline'}
          size="sm"
          aria-pressed={category === 'connected'}
          onClick={() => setCategory(category === 'connected' ? 'all' : 'connected')}
        >
          {apps.connectedCount} Connected
        </Button>
      </div>

      {!query.trim() ? (
        <div className="mt-3 flex flex-wrap gap-1.5 px-2">
          {[{ id: 'all', label: 'All' }, ...apps.categories].map((chip) => (
            <button
              key={chip.id}
              type="button"
              aria-pressed={category === chip.id}
              onClick={() => setCategory(chip.id)}
              className={cn(
                'rounded-full px-3 py-1 text-[13px] transition-colors',
                category === chip.id
                  ? 'bg-foreground text-background'
                  : 'bg-muted text-foreground/80 hover:bg-surface-hover',
              )}
            >
              {chip.label}
            </button>
          ))}
        </div>
      ) : null}

      {apps.notice ? <p className="mt-3 px-2 text-[13px] text-success">{apps.notice}</p> : null}
      {apps.error ? (
        <p role="alert" className="mt-3 px-2 text-[13px] text-destructive">
          {apps.error}
        </p>
      ) : null}

      {!apps.loaded ? (
        <p className="mt-6 flex items-center gap-2 px-2 text-[13px] text-muted-foreground">
          <Spinner className="size-3.5" /> Loading apps…
        </p>
      ) : (
        <>
          <Group title="Recommended" items={groups.recommended} apps={apps} onOpen={openDialog} />
          <Group title="Installed" items={groups.installed} apps={apps} onOpen={openDialog} />
          <Group title="Your Servers" items={groups.servers} apps={apps} onOpen={openDialog} />
        </>
      )}

      <div className="mt-6 flex gap-2 px-2">
        <Button variant="outline" size="sm" onClick={() => openDialog('add')}>
          Add from Git or Folder…
        </Button>
        <Button variant="ghost" size="sm" onClick={() => navigate('/plugins/agent')}>
          More in Plugins
        </Button>
      </div>

      <Dialog
        open={dialog !== null && (dialog.key === 'add' || open !== undefined)}
        onOpenChange={(next) => (next ? null : setDialog(null))}
      >
        <DialogContent className="sm:max-w-lg">
          {dialog?.key === 'add' ? (
            <AddAgentPlugin
              onInstalled={(plugin) => {
                apps.setNotice(`Installed ${plugin.displayName ?? plugin.name}.`)
                apps.reload()
                setDialog(null)
              }}
              onCancel={() => setDialog(null)}
            />
          ) : open ? (
            <AppDialog
              key={open.id}
              item={open}
              apps={apps}
              initialPage={dialog?.page}
              onClose={() => setDialog(null)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Group({
  title,
  items,
  apps,
  onOpen,
}: {
  title: string
  items: Connector[]
  apps: ReturnType<typeof useApps>
  onOpen: (id: string, page?: DialogTarget['page']) => void
}) {
  if (items.length === 0) return null
  return (
    <section className="mt-6">
      <h2 className="px-2 pb-1.5 text-sm font-semibold">{title}</h2>
      <div className="rounded-(--radius-card) border border-border bg-card px-2">
        <ul className="divide-y divide-border-subtle">
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-3 py-2.5">
              <button
                type="button"
                onClick={() => onOpen(item.id)}
                className="flex min-w-0 flex-1 items-center gap-3 text-left"
              >
                <AppIcon icon={item.icon} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm font-medium">
                    <span className="truncate">{item.name}</span>
                    {item.plugin?.hasHooks ? (
                      <ShieldAlert
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-label="Runs hooks on this host"
                      />
                    ) : null}
                  </span>
                  {item.description ? (
                    <span className="line-clamp-1 text-[12.5px] text-muted-foreground">{item.description}</span>
                  ) : null}
                  {item.error ? <span className="block text-[12.5px] text-destructive">{item.error}</span> : null}
                </span>
              </button>
              <Button
                variant="outline"
                size="sm"
                aria-label={`${connectorActionLabel(item.state)} ${item.name}`}
                disabled={apps.busyId === item.id}
                onClick={() => void connect(apps, item, onOpen)}
              >
                {apps.busyId === item.id ? <Spinner className="size-3.5" /> : connectorActionLabel(item.state)}
              </Button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function AppDialog({
  item,
  apps,
  initialPage,
  onClose,
}: {
  item: Connector
  apps: ReturnType<typeof useApps>
  /** Open on the sign-in (a link to it) or on the token form (Connect on an app that takes one). */
  initialPage?: DialogTarget['page']
  onClose: () => void
}) {
  const [signingIn, setSigningIn] = useState(
    initialPage === 'sign-in' && item.state === 'needs-auth' && item.mcp?.auth === 'oauth',
  )
  const [token, setToken] = useState(
    initialPage === 'token' && (item.mcp?.auth === 'token' || item.mcp?.auth === 'key'),
  )
  const mcp = item.mcp

  if (item.kind === 'plugin-installed' && item.plugin) {
    return (
      <AgentPluginDetail
        name={item.plugin.name}
        servers={item.plugin.servers}
        onChanged={() => apps.reload()}
        onUninstalled={() => {
          apps.reload()
          onClose()
        }}
      />
    )
  }
  if (item.kind === 'plugin-featured' && item.plugin?.source) {
    return (
      <AddAgentPlugin
        initialSource={item.plugin.source}
        onInstalled={(plugin) => {
          apps.setNotice(`Installed ${plugin.displayName ?? plugin.name}.`)
          apps.reload()
          onClose()
        }}
        onCancel={onClose}
      />
    )
  }
  if (signingIn && mcp) {
    return (
      <McpSignIn
        name={mcp.name}
        onDone={() => {
          apps.setNotice(`Connected to ${item.name}.`)
          apps.reload(true)
          onClose()
        }}
        onCancel={() => setSigningIn(false)}
      />
    )
  }
  if (token && mcp) {
    return <TokenDialog item={item} apps={apps} onDone={onClose} onCancel={() => setToken(false)} />
  }

  return (
    <>
      <DialogHeader>
        <div className="flex items-center gap-3">
          <AppIcon icon={item.icon} />
          <div className="min-w-0 flex-1">
            <DialogTitle>{item.name}</DialogTitle>
            <DialogDescription>{item.publisher ?? item.description}</DialogDescription>
          </div>
        </div>
      </DialogHeader>
      {item.description && item.publisher ? (
        <p className="text-[13px] text-muted-foreground">{item.description}</p>
      ) : null}
      {item.error ? (
        <p role="alert" className="text-[13px] text-destructive">
          {item.error}
        </p>
      ) : null}
      {mcp && item.state !== 'available' ? (
        <div className="flex items-center justify-between">
          <span className="text-sm">
            {statusText(item.state)}
            {mcp.toolCount > 0 ? <span className="text-muted-foreground"> · {mcp.toolCount} tools</span> : null}
          </span>
          <Switch
            aria-label={`${item.state === 'disabled' ? 'Turn on' : 'Turn off'} ${item.name}`}
            checked={item.state !== 'disabled'}
            disabled={apps.busyId === item.id}
            onCheckedChange={(checked) => void apps.setEnabled(item, checked)}
          />
        </div>
      ) : null}
      {mcp && mcp.tools.length > 0 ? (
        <ul className="max-h-40 overflow-y-auto rounded-lg border border-border-subtle px-3 py-1 text-[12.5px]">
          {mcp.tools.map((tool) => (
            <li key={tool} className="border-b border-border-subtle py-1 last:border-b-0">
              {tool}
            </li>
          ))}
        </ul>
      ) : null}
      <DialogFooter>
        {mcp && item.state === 'available' ? (
          <Button onClick={() => void connect(apps, item, () => {}, { setSigningIn, setToken })}>Connect</Button>
        ) : null}
        {mcp && item.state === 'needs-auth' && mcp.auth === 'oauth' ? (
          <Button onClick={() => setSigningIn(true)}>Sign In</Button>
        ) : null}
        {mcp && item.state !== 'available' && item.state !== 'needs-auth' && mcp.auth === 'oauth' ? (
          <Button variant="outline" onClick={() => void apps.signOut(item)}>
            Sign Out
          </Button>
        ) : null}
        {mcp && item.state !== 'available' && (mcp.auth === 'token' || mcp.auth === 'key') ? (
          <Button variant="outline" onClick={() => setToken(true)}>
            {mcp.auth === 'token' ? 'Replace Token' : 'Replace Key'}
          </Button>
        ) : null}
        {mcp && item.state !== 'available' ? (
          <Button
            variant="destructive"
            disabled={apps.busyId === item.id}
            onClick={() =>
              void apps
                .remove(item)
                .then(() => {
                  onClose()
                })
                .catch(() => {})
            }
          >
            Remove
          </Button>
        ) : null}
      </DialogFooter>
    </>
  )
}

function TokenDialog({
  item,
  apps,
  onDone,
  onCancel,
}: {
  item: Connector
  apps: ReturnType<typeof useApps>
  onDone: () => void
  onCancel: () => void
}) {
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const mcp = item.mcp!
  const isToken = mcp.auth === 'token'

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!value.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const secret = value.trim()
      const config =
        isToken && mcp.tokenHeader
          ? { url: mcp.url, headers: { [mcp.tokenHeader]: `${mcp.tokenPrefix ?? ''}${secret}` } }
          : mcp.keyParam && mcp.url
            ? { url: urlWithKey(mcp.url, mcp.keyParam, secret) }
            : null
      if (!config) return
      await apps.saveServer(item, config)
      apps.setNotice(`Connected to ${item.name}.`)
      onDone()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not save that.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <DialogHeader>
        <DialogTitle>{isToken ? 'Add Token' : 'Add Key'}</DialogTitle>
        <DialogDescription>{mcp.hint ?? `Paste the ${isToken ? 'token' : 'key'} for ${item.name}.`}</DialogDescription>
      </DialogHeader>
      <Input
        type="password"
        value={value}
        autoFocus
        spellCheck={false}
        className="mt-3 font-mono"
        aria-label={isToken ? 'Token' : 'API key'}
        onChange={(event) => setValue(event.target.value)}
      />
      {error ? (
        <p role="alert" className="mt-2 text-[13px] text-destructive">
          {error}
        </p>
      ) : null}
      {isToken ? (
        <a
          href="https://github.com/settings/personal-access-tokens/new"
          target="_blank"
          rel="noreferrer"
          className="mt-2 inline-flex items-center gap-1 text-[12.5px] text-accent-blue"
        >
          Create a token <ExternalLink className="size-3.5" aria-hidden="true" />
        </a>
      ) : null}
      <DialogFooter className="mt-4">
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || !value.trim()}>
          {busy ? 'Connecting…' : 'Connect'}
        </Button>
      </DialogFooter>
    </form>
  )
}

async function connect(
  apps: ReturnType<typeof useApps>,
  item: Connector,
  onOpen: (id: string, page?: DialogTarget['page']) => void,
  pages?: { setSigningIn: (open: boolean) => void; setToken: (open: boolean) => void },
) {
  const mcp = item.mcp
  if (item.plugin) {
    onOpen(item.id)
    return
  }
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
    if (pages) pages.setSigningIn(true)
    else onOpen(item.id)
    return
  }
  if ((mcp.auth === 'token' || mcp.auth === 'key') && (item.state === 'available' || item.state === 'failed')) {
    // Straight to the token form, as on the phone: the app's own dialog would only ask for Connect again.
    if (pages) pages.setToken(true)
    else onOpen(item.id, 'token')
    return
  }
  onOpen(item.id)
}

/** The dialog showing: `add` (install a plugin) or an app, maybe opened on one of its pages. */
type DialogTarget = { key: string; page?: 'sign-in' | 'token' }

/** The dialog a link opens: `notion` opens that app, `sign-in/notion` opens it on its sign-in. */
function linkedDialog(subpath: string): DialogTarget | null {
  const [page, key] = subpath.split('/')
  if (!page) return null
  if (page === 'sign-in' && key) return { key: decodeURIComponent(key), page: 'sign-in' }
  return { key: decodeURIComponent(page) }
}

function statusText(state: ConnectorState) {
  switch (state) {
    case 'connected':
      return 'Connected'
    case 'needs-auth':
      return 'Needs sign-in'
    case 'failed':
      return 'Failed'
    case 'disabled':
      return 'Off'
    case 'pending-approval':
      return 'Needs review'
    case 'checking':
      return 'Checking'
    case 'available':
      return 'Not connected'
  }
}
