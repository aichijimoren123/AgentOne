import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronRight, Plus, TriangleAlert } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { PhoneButtonRow, PhoneGroup, PhoneNavRow } from '@/components/mobile/phone-form'
import { PhoneSheet } from '@/components/mobile/PhoneSheet'
import { RowButton } from '@/components/settings/SettingsGroup'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useServerEvents } from '@/state/events-context'
import type { AgentPluginSummary } from '@/types'
import { AddAgentPlugin } from './AddAgentPlugin'
import { AgentPluginDetail } from './AgentPluginDetail'
import { AgentPluginIcon } from './AgentPluginIcon'
import { Empty, GroupTitle } from './parts'

function countsSummary(plugin: AgentPluginSummary): string {
  if (!plugin.ok) return 'Could not load'
  const parts: string[] = []
  if (plugin.counts.skills > 0) parts.push(`${plugin.counts.skills} skill${plugin.counts.skills === 1 ? '' : 's'}`)
  if (plugin.counts.mcpServers > 0) parts.push(`${plugin.counts.mcpServers} MCP`)
  if (plugin.counts.hooks > 0) parts.push(`${plugin.counts.hooks} hook${plugin.counts.hooks === 1 ? '' : 's'}`)
  return parts.length > 0 ? parts.join(' · ') : 'No components'
}

function sortAgentPlugins(list: AgentPluginSummary[]): AgentPluginSummary[] {
  return [...list].sort((a, b) => {
    if (a.pendingApproval !== b.pendingApproval) return a.pendingApproval ? -1 : 1
    return (a.displayName ?? a.name).localeCompare(b.displayName ?? b.name)
  })
}

export function AgentPluginsTab({ query, initialPlugin }: { query: string; initialPlugin?: string }) {
  const isPhone = useMediaQuery('(max-width: 767px)')
  const [plugins, setPlugins] = useState<AgentPluginSummary[] | null>(null)
  const [registryError, setRegistryError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [selectedName, setSelectedName] = useState<string | null>(initialPlugin ?? null)
  const [adding, setAdding] = useState(false)
  const openName = selectedName ?? initialPlugin ?? null
  const setOpenName = setSelectedName

  const load = useCallback(() => {
    api
      .listAgentPlugins()
      .then((res) => {
        setPlugins(res.plugins)
        setRegistryError(res.registryError)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load plugins.')))
  }, [])

  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'plugins' || event.type === 'hello') load()
  })

  const sorted = useMemo(() => (plugins ? sortAgentPlugins(plugins) : null), [plugins])

  const shown = useMemo(() => {
    if (!sorted) return []
    const needle = query.trim().toLowerCase()
    if (!needle) return sorted
    return sorted.filter((p) =>
      [p.name, p.displayName ?? '', p.description ?? ''].some((text) => text.toLowerCase().includes(needle)),
    )
  }, [sorted, query])

  async function toggleEnabled(plugin: AgentPluginSummary, enabled: boolean) {
    setBusy(plugin.name)
    setError(null)
    try {
      await api.patchAgentPlugin(plugin.name, { enabled })
      load()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not switch that plugin.'))
    } finally {
      setBusy(null)
    }
  }

  const openSummary = plugins?.find((p) => p.name === openName) ?? null

  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2 px-2">
        <p className="text-[12px] text-muted-foreground">
          Portable Agent Plugins installed on this machine (
          <code className="font-mono text-[11.5px]">~/.agents/plugins</code>
          ).
        </p>
        {!isPhone ? (
          <RowButton onClick={() => setAdding(true)}>
            <Plus className="size-3.5" aria-hidden="true" />
            Add plugin
          </RowButton>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="mb-3 px-2 text-[13px] text-destructive">
          {error}
        </p>
      ) : null}

      {registryError ? (
        <p
          role="alert"
          className="mb-3 flex items-center gap-2 rounded-lg bg-warning-subtle px-3 py-2 text-[12px] text-warning"
        >
          <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" />
          {registryError}
        </p>
      ) : null}

      {plugins === null ? (
        <div className="flex items-center gap-2 px-2 py-6 text-[13px] text-muted-foreground">
          <Spinner className="size-3.5" /> Loading plugins…
        </div>
      ) : isPhone ? (
        <>
          {plugins.length === 0 ? (
            <Empty
              title="No plugins installed"
              detail="Install an Agent Plugin from a Git repository or a local folder on this machine."
            />
          ) : shown.length === 0 ? (
            <p className="px-2 py-6 text-[13px] text-muted-foreground">Nothing matches “{query}”.</p>
          ) : (
            <PhoneGroup label="Installed plugins">
              {shown.map((plugin) => (
                <PhoneNavRow
                  key={plugin.name}
                  leading={<AgentPluginIcon name={plugin.name} hasIcon={plugin.hasIcon} />}
                  title={
                    <span className="flex items-center gap-1.5">
                      <span className="truncate">{plugin.displayName ?? plugin.name}</span>
                      {plugin.version ? (
                        <span className="text-footnote text-muted-foreground">v{plugin.version}</span>
                      ) : null}
                    </span>
                  }
                  subtitle={countsSummary(plugin)}
                  caution={plugin.pendingApproval || plugin.failureCount > 0 || !plugin.ok}
                  value={
                    plugin.pendingApproval
                      ? 'Needs approval'
                      : plugin.failureCount > 0
                        ? `${plugin.failureCount} failed`
                        : !plugin.ok
                          ? 'Error'
                          : plugin.enabled
                            ? 'On'
                            : 'Off'
                  }
                  onClick={() => setOpenName(plugin.name)}
                />
              ))}
            </PhoneGroup>
          )}
          <PhoneGroup>
            <PhoneButtonRow onClick={() => setAdding(true)}>Add plugin…</PhoneButtonRow>
          </PhoneGroup>
        </>
      ) : plugins.length === 0 ? (
        <Empty
          title="No plugins installed"
          detail="Install an Agent Plugin from GitHub, a Git URL, or a local folder to add skills, MCP servers, and hooks."
        />
      ) : shown.length === 0 ? (
        <p className="px-2 py-6 text-[13px] text-muted-foreground">Nothing matches “{query}”.</p>
      ) : (
        <section className="mb-7">
          <GroupTitle title="Installed" count={shown.length} />
          <ul className="divide-y divide-border-subtle rounded-xl border border-border bg-card">
            {shown.map((plugin) => (
              <li key={plugin.name} className="flex items-center gap-3 px-3.5 py-2.5">
                <button
                  type="button"
                  onClick={() => setOpenName(plugin.name)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <AgentPluginIcon name={plugin.name} hasIcon={plugin.hasIcon} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[13px] font-medium">{plugin.displayName ?? plugin.name}</span>
                      {plugin.version ? (
                        <span className="text-[11.5px] text-muted-foreground">v{plugin.version}</span>
                      ) : null}
                      {plugin.pendingApproval ? (
                        <Badge variant="outline" className="border-warning/50 text-warning">
                          Needs approval
                        </Badge>
                      ) : null}
                      {plugin.failureCount > 0 ? (
                        <Badge variant="destructive">{plugin.failureCount} failed</Badge>
                      ) : null}
                      {!plugin.ok ? <Badge variant="destructive">Error</Badge> : null}
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] text-muted-foreground">
                      {countsSummary(plugin)}
                      {plugin.description ? ` — ${plugin.description}` : ''}
                    </span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
                <Switch
                  aria-label={`${plugin.enabled ? 'Turn off' : 'Turn on'} ${plugin.displayName ?? plugin.name}`}
                  checked={plugin.enabled}
                  disabled={busy === plugin.name || plugin.pendingApproval || !plugin.ok}
                  onCheckedChange={(enabled) => void toggleEnabled(plugin, enabled)}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {isPhone ? (
        <>
          <PhoneSheet
            open={openName !== null}
            onOpenChange={(next) => {
              if (!next) setOpenName(null)
            }}
            title={openSummary?.displayName ?? openName ?? 'Plugin'}
            surface="grouped"
          >
            {openName ? (
              <AgentPluginDetail
                name={openName}
                phone
                onChanged={load}
                onUninstalled={() => {
                  setOpenName(null)
                  load()
                }}
              />
            ) : null}
          </PhoneSheet>

          <PhoneSheet open={adding} onOpenChange={setAdding} title="Add plugin" surface="grouped">
            <AddAgentPlugin
              phone
              onInstalled={(installed) => {
                setAdding(false)
                load()
                setOpenName(installed.name)
              }}
              onCancel={() => setAdding(false)}
            />
          </PhoneSheet>
        </>
      ) : (
        <>
          <Dialog
            open={openName !== null}
            onOpenChange={(next) => {
              if (!next) setOpenName(null)
            }}
          >
            <DialogContent className="sm:max-w-xl">
              {openName ? (
                <AgentPluginDetail
                  name={openName}
                  onChanged={load}
                  onUninstalled={() => {
                    setOpenName(null)
                    load()
                  }}
                />
              ) : null}
            </DialogContent>
          </Dialog>

          <Dialog open={adding} onOpenChange={setAdding}>
            <DialogContent className="sm:max-w-lg">
              <AddAgentPlugin
                onInstalled={(installed) => {
                  setAdding(false)
                  load()
                  setOpenName(installed.name)
                }}
                onCancel={() => setAdding(false)}
              />
            </DialogContent>
          </Dialog>
        </>
      )}
    </>
  )
}
