import { useCallback, useContext, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { EventsContext } from '@/state/events-context'
import { TerminalContext } from '@/state/terminal-context'
import type { Connector, ConnectorList, ConnectorState, McpServer } from '@/types'

/**
 * Settings → Apps, shared by the phone pages and the desktop section (docs/plan/settings-apps.md).
 * The last list stays in memory so a page pushed on top of it is not blank while it reloads.
 */

let lastConnectors: ConnectorList | null = null
/** The host `lastConnectors` came from (a hub's terminal id; null on a standalone desk). */
let lastHost: string | null = null

/** A line the list shows after a sign-in or an install, until the next load replaces it. */
let appsNotice: string | null = null

export function resetAppsCache() {
  lastConnectors = null
  lastHost = null
  appsNotice = null
}

export function useApps() {
  // On a hub the apps belong to the open host; on its host list there is none to ask.
  const terminals = useContext(TerminalContext)
  const noHost = Boolean(terminals?.hub && !terminals.current)
  const host = terminals?.current?.id ?? null
  const [data, setData] = useState<ConnectorList | null>(lastHost === host ? lastConnectors : null)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNoticeState] = useState<string | null>(appsNotice)
  const events = useContext(EventsContext)
  // Another host opened: its own list, not the last one's, until it loads.
  const [shownHost, setShownHost] = useState(host)
  if (shownHost !== host) {
    setShownHost(host)
    setData(lastHost === host ? lastConnectors : null)
  }

  const load = useCallback(
    (refresh = false) => {
      if (noHost) return
      api
        .listConnectors(refresh)
        .then((next) => {
          lastConnectors = next
          lastHost = host
          setData(next)
          setError(next.errors[0] ?? null)
        })
        .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load apps.')))
    },
    [host, noHost],
  )

  useEffect(() => {
    load()
  }, [load])

  useEffect(() => {
    if (!events) return
    return events.subscribe((event) => {
      if (event.type === 'plugins' || event.type === 'hello') load()
    })
  }, [events, load])

  const setNotice = useCallback((text: string | null) => {
    appsNotice = text
    setNoticeState(text)
  }, [])

  const saveServer = useCallback(
    async (item: Connector, config: Record<string, unknown>) => {
      if (!item.mcp) return
      setBusyId(item.id)
      setError(null)
      try {
        const taken = (data?.items ?? []).flatMap((row) => (row.mcp && row.state !== 'available' ? [row.mcp.name] : []))
        const name = item.state === 'available' ? nextServerName(item.mcp.name, taken) : item.mcp.name
        await api.saveMcpServer(null, name, 'user', {
          ...config,
          ...(item.description ? { description: item.description } : {}),
        })
        load(true)
        return name
      } catch (reason) {
        setError(errorMessage(reason, 'Could not connect that app.'))
        throw reason
      } finally {
        setBusyId(null)
      }
    },
    [data, load],
  )

  return {
    items: data?.items ?? [],
    connectedCount: data?.connectedCount ?? 0,
    categories: data?.categories ?? [],
    error,
    loaded: data !== null,
    busyId,
    notice,
    setNotice,
    reload: load,
    saveServer,
    async setEnabled(item: Connector, enabled: boolean) {
      if (!item.mcp) return
      setBusyId(item.id)
      try {
        await api.setMcpServerEnabled(null, item.mcp.name, 'user', enabled)
        load(true)
      } catch (reason) {
        setError(errorMessage(reason, 'Could not change that app.'))
      } finally {
        setBusyId(null)
      }
    },
    async remove(item: Connector) {
      if (!item.mcp) return
      setBusyId(item.id)
      try {
        await api.removeMcpServer(null, item.mcp.name, 'user')
        load(true)
      } catch (reason) {
        setError(errorMessage(reason, 'Could not remove that app.'))
        throw reason
      } finally {
        setBusyId(null)
      }
    },
    async signOut(item: Connector) {
      if (!item.mcp) return
      setBusyId(item.id)
      try {
        await api.signOutMcpServer(null, item.mcp.name)
        load(true)
      } catch (reason) {
        setError(errorMessage(reason, 'Could not sign out.'))
      } finally {
        setBusyId(null)
      }
    },
  }
}

export function useConnectedAppCount() {
  return useAppsRow().value
}

/**
 * What the Settings list needs from Apps: the row's value ("2 Connected"), and the title of a page a link opened
 * directly (`#/settings/apps/sign-in/notion`), which has no title of its own from a push.
 */
export function useAppsRow() {
  const { connectedCount, loaded, items } = useApps()
  return {
    value: loaded && connectedCount > 0 ? `${connectedCount} Connected` : undefined,
    titleFor: (subpath: string) => appsPageTitle(subpath, items),
  }
}

/** The title bar of an Apps page, from its subpath: `sign-in/notion` is "Sign In to Notion". */
export function appsPageTitle(subpath: string, items: Connector[]): string | undefined {
  const [page, key] = subpath.split('/')
  if (!page) return undefined
  const item = key ? findConnector(items, key) : undefined
  const name = item?.name ?? (key ? decodeURIComponent(key) : '')
  switch (page) {
    case 'sign-in':
      return `Sign In to ${name}`
    case 'token':
      return item?.mcp?.auth === 'key' ? 'Add Key' : 'Add Token'
    case 'add':
      return key ? `Install ${name}` : 'Add Plugin'
    case 'plugin':
      return name
    default:
      return findConnector(items, page)?.name ?? decodeURIComponent(page)
  }
}

/**
 * Where to connect an MCP server from outside Settings (the composer's "+" sheet). Apps holds your own servers;
 * one that signs in with OAuth and needs it opens straight on its sign-in page. A project's server, or one a
 * plugin brings, is not in Apps, so it opens Plugins → MCPs as before.
 */
export function appsPathForServer(server: Pick<McpServer, 'name' | 'scope' | 'pluginName' | 'oauth' | 'state'>) {
  const subpath = appsSubpathForServer(server)
  return subpath === null ? '/plugins/mcps' : `/settings/apps/${subpath}`
}

/** The server's page inside Apps (`sign-in/notion`, `notion`), or null when it is not in Apps (a project's, a plugin's). */
export function appsSubpathForServer(server: Pick<McpServer, 'name' | 'scope' | 'pluginName' | 'oauth' | 'state'>) {
  if (server.scope !== 'user' || server.pluginName) return null
  const key = encodeURIComponent(server.name)
  return server.oauth && server.state === 'needs-auth' ? `sign-in/${key}` : key
}

/** The name written into `mcp.json`. A second copy of one already there gets a number. */
export function nextServerName(base: string, taken: string[]) {
  let name = base
  for (let copy = 2; taken.includes(name); copy += 1) name = `${base}-${copy}`
  return name
}

export function connectorActionLabel(state: ConnectorState): string {
  switch (state) {
    case 'available':
      return 'Connect'
    case 'connected':
      return 'Connected'
    case 'needs-auth':
      return 'Sign In'
    case 'failed':
      return 'Retry'
    case 'disabled':
      return 'Off'
    case 'pending-approval':
      return 'Review'
    case 'checking':
      return 'Checking'
  }
}

/** Category chips filter Recommended only. Connected filters every group. A search ignores the chip. */
export function filterConnectors(items: Connector[], options: { query: string; category: string }): Connector[] {
  const needle = options.query.trim().toLowerCase()
  if (needle) {
    return items.filter((item) =>
      `${item.name} ${item.description ?? ''} ${item.publisher ?? ''} ${item.keywords.join(' ')}`
        .toLowerCase()
        .includes(needle),
    )
  }
  if (options.category === 'connected') return items.filter((item) => item.state === 'connected')
  if (options.category !== 'all') {
    return items.filter((item) => {
      if (item.kind === 'plugin-installed' || item.kind === 'mcp-custom') return true
      return item.category === options.category
    })
  }
  return items
}

export function groupConnectors(items: Connector[]) {
  return {
    recommended: items.filter((item) => item.kind === 'mcp-catalog' || item.kind === 'plugin-featured'),
    installed: items.filter((item) => item.kind === 'plugin-installed'),
    servers: items.filter((item) => item.kind === 'mcp-custom'),
  }
}

export function findConnector(items: Connector[], key: string): Connector | undefined {
  const decoded = decodeURIComponent(key)
  return items.find(
    (item) =>
      item.id === decoded ||
      item.id === `server:${decoded}` ||
      item.id === `mcp:${decoded}` ||
      item.id === `plugin:${decoded}` ||
      item.mcp?.name === decoded ||
      item.plugin?.name === decoded,
  )
}

/** Puts a key on a catalog URL, for a server that authenticates with a query parameter. */
export function urlWithKey(url: string, param: string, key: string) {
  const next = new URL(url)
  next.searchParams.set(param, key)
  return next.toString()
}
