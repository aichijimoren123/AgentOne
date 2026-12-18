import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronRight, Plus, RefreshCw } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { RowButton } from '@/components/settings/SettingsGroup'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { navigate } from '@/hooks/use-hash-route'
import { cn } from '@/lib/utils'
import { useServerEvents } from '@/state/events-context'
import type { McpServer, McpServerState, Project } from '@/types'
import { McpCatalog } from './McpCatalog'
import { McpForm } from './McpForm'
import { McpSignIn } from './McpSignIn'
import { Empty, GroupTitle, SourceTag } from './parts'

const EXPOSURE_LABEL: Record<McpServer['exposure'], string> = {
  codemode: 'codemode',
  deferred: 'via tool search',
  direct: 'direct',
  hidden: 'hidden',
}

/** Problems first, so they are dealt with; then working servers; then the ones switched off. */
function groupOf(server: McpServer): 'attention' | 'connected' | 'disabled' {
  if (server.state === 'disabled') return 'disabled'
  if (server.state === 'connected' || server.state === 'connecting') return 'connected'
  return 'attention'
}

const DOT: Record<McpServerState, string> = {
  connected: 'bg-success',
  connecting: 'bg-warning',
  disconnected: 'bg-warning',
  'needs-auth': 'bg-warning',
  failed: 'bg-destructive',
  disabled: 'bg-foreground/25',
  unknown: 'bg-foreground/25',
}

function subtitle(server: McpServer) {
  switch (server.state) {
    case 'connected': {
      const tools = `${server.tools.length} tool${server.tools.length === 1 ? '' : 's'}`
      return server.resources ? `${tools}, resources` : tools
    }
    case 'needs-auth':
      if (server.authProvider) return `Needs a ${server.authProvider} login`
      return server.oauth ? 'Needs sign-in' : 'Needs a sign-in this page cannot do'
    case 'failed':
      return server.error ?? 'Could not start'
    case 'connecting':
      return 'Connecting…'
    case 'disconnected':
      return 'Disconnected; reconnects on the next call'
    case 'disabled':
      return 'Off'
    default:
      return server.error ?? 'Not checked yet'
  }
}

/**
 * The MCP servers this terminal has, from its `~/.pi/agent/mcp.json` and the project's
 * `.pi/mcp.json`, with what pi saw when it connected to each.
 */
export function McpTab({ project, query }: { project: Project; query: string }) {
  const [servers, setServers] = useState<McpServer[] | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [checking, setChecking] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [editing, setEditing] = useState<McpServer | 'new' | null>(null)
  // Adding starts at the list of servers people use; the blank form is one click away.
  const [browsing, setBrowsing] = useState(false)
  const [signingIn, setSigningIn] = useState<McpServer | null>(null)

  const load = useCallback(
    (refresh = false) => {
      api
        .listMcpServers(project.id, refresh)
        .then((result) => {
          setServers(result.servers)
          setErrors(result.errors)
          setError(null)
        })
        .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load the MCP servers.')))
        .finally(() => setChecking(false))
    },
    [project.id],
  )

  useEffect(() => load(), [load])
  useServerEvents((event) => {
    if (event.type === 'plugins' || event.type === 'hello') load()
  })

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!servers) return []
    if (!needle) return servers
    return servers.filter((server) =>
      [server.name, server.description ?? '', server.command ?? '', server.url ?? ''].some((text) =>
        text.toLowerCase().includes(needle),
      ),
    )
  }, [servers, query])

  async function change(name: string, work: () => Promise<{ servers: McpServer[]; errors: string[] }>) {
    setBusy(name)
    setError(null)
    try {
      const result = await work()
      setServers(result.servers)
      setErrors(result.errors)
    } catch (reason) {
      setError(errorMessage(reason, 'That did not work.'))
    } finally {
      setBusy(null)
    }
  }

  const selected = servers?.find((server) => server.name === open) ?? null
  const groups = [
    { id: 'attention', title: 'Needs attention' },
    { id: 'connected', title: 'Connected' },
    { id: 'disabled', title: 'Off' },
  ] as const

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2 px-2">
        <p className="text-[12px] text-muted-foreground">
          Tools from these servers reach the agent in every chat on this machine. Ones that may change things still ask
          first.
        </p>
        <div className="flex shrink-0 items-center gap-1.5">
          <RowButton
            onClick={() => {
              setChecking(true)
              load(true)
            }}
            disabled={checking}
            aria-label="Check the servers again"
          >
            {checking ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" aria-hidden="true" />}
            Check
          </RowButton>
          <RowButton
            onClick={() => {
              setBrowsing(true)
              setEditing(null)
            }}
          >
            <Plus className="size-3.5" aria-hidden="true" />
            New server
          </RowButton>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mb-3 px-2 text-[13px] text-destructive">
          {error}
        </p>
      ) : null}
      {errors.length ? (
        <ul className="mb-4 flex flex-col gap-1 rounded-lg bg-warning-subtle px-3 py-2 text-[12px] text-warning">
          {errors.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      ) : null}

      {servers === null ? (
        <div className="flex items-center gap-2 px-2 py-6 text-[13px] text-muted-foreground">
          <Spinner className="size-3.5" /> Connecting to the servers…
        </div>
      ) : servers.length === 0 ? (
        <Empty
          title="No MCP servers yet"
          detail="Add one to give the agent new tools: a local command (stdio) or a remote URL (HTTP)."
        />
      ) : shown.length === 0 ? (
        <p className="px-2 py-6 text-[13px] text-muted-foreground">Nothing matches “{query}”.</p>
      ) : (
        groups.map(({ id, title }) => {
          const list = shown.filter((server) => groupOf(server) === id)
          if (!list.length) return null
          return (
            <section key={id} className="mb-7">
              <GroupTitle title={title} count={list.length} />
              <ul className="divide-y divide-border-subtle rounded-xl border border-border bg-card">
                {list.map((server) => (
                  <li key={`${server.scope}:${server.name}`} className="flex items-center gap-3 px-3.5 py-2.5">
                    <button
                      type="button"
                      onClick={() => setOpen(server.name)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', DOT[server.state])} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-medium">{server.name}</span>
                          <SourceTag>
                            {server.pluginName ? 'Plugin' : server.scope === 'project' ? 'Project' : 'User'}
                          </SourceTag>
                        </span>
                        <span
                          className={cn(
                            'mt-0.5 block truncate text-[12px]',
                            server.state === 'failed' ? 'text-destructive' : 'text-muted-foreground',
                          )}
                        >
                          {subtitle(server)}
                        </span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                    <Switch
                      aria-label={`${server.enabled ? 'Turn off' : 'Turn on'} ${server.name}`}
                      checked={server.enabled}
                      disabled={busy === server.name || Boolean(server.pluginName)}
                      onCheckedChange={(enabled) =>
                        change(server.name, () =>
                          api.setMcpServerEnabled(project.id, server.name, server.scope, enabled),
                        )
                      }
                    />
                  </li>
                ))}
              </ul>
            </section>
          )
        })
      )}

      <McpDetail
        server={selected}
        busy={busy !== null}
        onClose={() => setOpen(null)}
        onEdit={(server) => {
          setOpen(null)
          setEditing(server)
        }}
        onRemove={(server) =>
          change(server.name, async () => {
            const result = await api.removeMcpServer(project.id, server.name, server.scope)
            setOpen(null)
            return result
          })
        }
        onSignIn={(server) => {
          setOpen(null)
          setSigningIn(server)
        }}
        onSignOut={(server) => change(server.name, () => api.signOutMcpServer(project.id, server.name))}
      />

      <Dialog open={signingIn !== null} onOpenChange={(next) => (next ? null : setSigningIn(null))}>
        <DialogContent className="sm:max-w-lg">
          {signingIn ? (
            <McpSignIn
              projectId={project.id}
              name={signingIn.name}
              onDone={() => {
                setSigningIn(null)
                load(true)
              }}
              onCancel={() => {
                setSigningIn(null)
                load()
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={browsing} onOpenChange={(next) => (next ? null : setBrowsing(false))}>
        <DialogContent className="sm:max-w-xl">
          <McpCatalog
            projectId={project.id}
            scope="user"
            taken={(servers ?? []).map((server) => server.name)}
            onAdded={(result) => {
              setServers(result.servers as McpServer[])
              setErrors(result.errors)
              setBrowsing(false)
            }}
            onCancel={() => setBrowsing(false)}
            onManual={() => {
              setBrowsing(false)
              setEditing('new')
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={editing !== null} onOpenChange={(next) => (next ? null : setEditing(null))}>
        <DialogContent className="sm:max-w-lg">
          {editing !== null ? (
            <McpForm
              project={project}
              server={editing === 'new' ? null : editing}
              taken={(servers ?? []).map((server) => server.name)}
              onSaved={(result) => {
                setServers(result.servers)
                setErrors(result.errors)
                setEditing(null)
              }}
              onCancel={() => setEditing(null)}
              onBrowse={
                editing === 'new'
                  ? () => {
                      setEditing(null)
                      setBrowsing(true)
                    }
                  : undefined
              }
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Where a server's entry is, how it connects, why it failed, and its tools. */
function McpDetail({
  server,
  busy,
  onClose,
  onEdit,
  onRemove,
  onSignIn,
  onSignOut,
}: {
  server: McpServer | null
  busy: boolean
  onClose: () => void
  onEdit: (server: McpServer) => void
  onRemove: (server: McpServer) => void
  onSignIn: (server: McpServer) => void
  onSignOut: (server: McpServer) => void
}) {
  const [confirming, setConfirming] = useState<string | null>(null)
  const asking = confirming !== null && confirming === server?.name

  return (
    <Dialog open={server !== null} onOpenChange={(next) => (next ? null : onClose())}>
      <DialogContent className="sm:max-w-lg">
        {server ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <span aria-hidden="true" className={cn('size-2 rounded-full', DOT[server.state])} />
                {server.name}
              </DialogTitle>
              <DialogDescription>{server.description ?? subtitle(server)}</DialogDescription>
            </DialogHeader>

            <dl className="grid grid-cols-[96px_1fr] gap-x-3 gap-y-2 text-[12.5px]">
              <dt className="text-muted-foreground">Config</dt>
              <dd className="font-mono text-[12px] break-all">{server.source}</dd>
              <dt className="text-muted-foreground">{server.transport === 'http' ? 'URL' : 'Command'}</dt>
              <dd className="font-mono text-[12px] break-all">{server.url ?? server.command}</dd>
              <dt className="text-muted-foreground">Tools reach</dt>
              <dd>{EXPOSURE_LABEL[server.exposure]}</dd>
              {server.envKeys.length ? (
                <>
                  <dt className="text-muted-foreground">Environment</dt>
                  <dd className="font-mono text-[12px] break-all">{server.envKeys.join(', ')}</dd>
                </>
              ) : null}
              {server.headerKeys.length ? (
                <>
                  <dt className="text-muted-foreground">Headers</dt>
                  <dd className="font-mono text-[12px] break-all">{server.headerKeys.join(', ')}</dd>
                </>
              ) : null}
            </dl>

            {server.error && server.state !== 'connected' ? (
              <pre className="max-h-40 overflow-auto rounded-lg bg-destructive/5 px-3 py-2 font-mono text-[11.5px] whitespace-pre-wrap text-destructive">
                {server.error}
              </pre>
            ) : null}
            {server.transport === 'http' && server.oauth ? (
              <p className="rounded-lg bg-muted px-3 py-2 text-[12.5px]">
                {server.signedIn
                  ? 'Signed in on this machine. Tokens are stored in pi’s mcp-auth.json; they are never shown here.'
                  : 'This server signs in with OAuth. Approve it in the browser; nothing is stored in mcp.json.'}
              </p>
            ) : null}

            {server.tools.length ? (
              <div>
                <p className="mb-1.5 text-[12px] text-muted-foreground">{server.tools.length} tools</p>
                <ul className="flex max-h-48 flex-wrap gap-1.5 overflow-auto">
                  {server.tools.map((tool) => (
                    <li key={tool.name} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11.5px]">
                      {tool.name}
                      {tool.exposure !== server.exposure ? (
                        <span className="ml-1 text-muted-foreground">({EXPOSURE_LABEL[tool.exposure]})</span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <DialogFooter>
              {server.pluginName ? (
                <Button
                  variant="outline"
                  onClick={() => {
                    onClose()
                    navigate(`/plugins/agent/${encodeURIComponent(server.pluginName!)}`)
                  }}
                >
                  View in plugin ({server.pluginName})
                </Button>
              ) : asking ? (
                <>
                  <Button variant="outline" onClick={() => setConfirming(null)} disabled={busy}>
                    Keep it
                  </Button>
                  <Button variant="destructive" onClick={() => onRemove(server)} disabled={busy}>
                    Remove {server.name}
                  </Button>
                </>
              ) : (
                <>
                  {server.oauth && !server.authProvider ? (
                    <Button variant="outline" onClick={() => onSignIn(server)} disabled={busy}>
                      {server.signedIn ? 'Sign in again' : 'Sign in'}
                    </Button>
                  ) : null}
                  {server.oauth && server.signedIn && !server.authProvider ? (
                    <Button variant="ghost" onClick={() => onSignOut(server)} disabled={busy}>
                      Sign out
                    </Button>
                  ) : null}
                  <Button variant="outline" onClick={() => setConfirming(server.name)} disabled={busy}>
                    Remove
                  </Button>
                  <Button onClick={() => onEdit(server)} disabled={busy}>
                    Edit
                  </Button>
                </>
              )}
            </DialogFooter>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
