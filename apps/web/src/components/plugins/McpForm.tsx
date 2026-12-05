import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { playContentEnter, useSlidingIndicator } from '@/hooks/use-sliding-indicator'
import { cn } from '@/lib/utils'
import type { McpExposure, McpServer, Project } from '@/types'

type Result = { servers: McpServer[]; errors: string[] }
type Mode = 'stdio' | 'http' | 'json'

const EXPOSURES: { id: McpExposure; label: string; hint: string }[] = [
  { id: 'codemode', label: 'Codemode', hint: 'Only from codemode scripts (pi’s default)' },
  { id: 'deferred', label: 'Tool search', hint: 'Declared after tool_search finds them' },
  { id: 'direct', label: 'Direct', hint: 'Declared to the model in every request' },
]

/** `KEY=value` lines, as they are easy to paste from a shell or an `.env` file. */
function parsePairs(text: string, separator: '=' | ':'): Record<string, string> | string {
  const out: Record<string, string> = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const at = line.indexOf(separator)
    if (at <= 0) return `“${line}” is not ${separator === '=' ? 'KEY=value' : 'Name: value'}.`
    out[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  return out
}

function formatPairs(values: unknown, separator: '=' | ': ') {
  if (!values || typeof values !== 'object') return ''
  return Object.entries(values as Record<string, unknown>)
    .map(([key, value]) => `${key}${separator}${String(value)}`)
    .join('\n')
}

/**
 * Pasted JSON in the usual shapes: Claude Desktop / Cursor (`{ "mcpServers": { … } }`), VS Code
 * (`{ "servers": { … } }`), or one entry with a name given above.
 */
function parseImport(text: string, name: string): { name: string; config: Record<string, unknown> }[] | string {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return 'That is not valid JSON.'
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return 'Paste a JSON object.'
  const object = parsed as Record<string, unknown>
  const servers = (object.mcpServers ?? object.servers) as Record<string, unknown> | undefined
  if (servers && typeof servers === 'object') {
    const entries = Object.entries(servers).filter(
      (entry): entry is [string, Record<string, unknown>] => !!entry[1] && typeof entry[1] === 'object',
    )
    if (!entries.length) return 'No servers in that JSON.'
    return entries.map(([key, config]) => ({ name: key, config }))
  }
  if (!name.trim()) return 'Give the server a name, or paste an object with "mcpServers".'
  return [{ name: name.trim(), config: object }]
}

/**
 * Adds a server, or edits one. Secrets come back masked: leaving a masked value as it is keeps
 * the stored one, so editing a server never needs its tokens again.
 */
export function McpForm({
  project,
  server,
  taken,
  onSaved,
  onCancel,
  onBrowse,
}: {
  project: Project
  server: McpServer | null
  taken: string[]
  onSaved: (result: Result) => void
  onCancel: () => void
  /** Only when adding: switch to the list of servers people use most. */
  onBrowse?: () => void
}) {
  const config = server?.config ?? {}
  const [mode, setMode] = useState<Mode>(server?.transport ?? 'stdio')
  const [name, setName] = useState(server?.name ?? '')
  const [scope, setScope] = useState<'user' | 'project'>(server?.scope ?? 'user')
  const [command, setCommand] = useState(typeof config.command === 'string' ? config.command : '')
  const [args, setArgs] = useState(Array.isArray(config.args) ? (config.args as string[]).join('\n') : '')
  const [env, setEnv] = useState(formatPairs(config.env, '='))
  const [url, setUrl] = useState(typeof config.url === 'string' ? config.url : '')
  const [headers, setHeaders] = useState(formatPairs(config.headers, ': '))
  const [description, setDescription] = useState(typeof config.description === 'string' ? config.description : '')
  const [exposure, setExposure] = useState<McpExposure>(server?.exposure ?? 'codemode')
  const [json, setJson] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function entries(): { name: string; config: Record<string, unknown> }[] | string {
    if (mode === 'json') return parseImport(json, name)
    if (!name.trim()) return 'Give the server a name.'
    const base: Record<string, unknown> = { ...config }
    delete base.command
    delete base.args
    delete base.env
    delete base.url
    delete base.headers
    if (description.trim()) base.description = description.trim()
    else delete base.description
    if (exposure === 'codemode') delete base.exposure
    else base.exposure = exposure
    if (mode === 'stdio') {
      if (!command.trim()) return 'Give the command that starts the server, such as npx.'
      const envValues = parsePairs(env, '=')
      if (typeof envValues === 'string') return envValues
      const argList = args
        .split('\n')
        .map((arg) => arg.trim())
        .filter(Boolean)
      return [
        {
          name: name.trim(),
          config: {
            ...base,
            command: command.trim(),
            ...(argList.length ? { args: argList } : {}),
            ...(Object.keys(envValues).length ? { env: envValues } : {}),
          },
        },
      ]
    }
    if (!url.trim()) return 'Give the server URL.'
    const headerValues = parsePairs(headers, ':')
    if (typeof headerValues === 'string') return headerValues
    return [
      {
        name: name.trim(),
        config: { ...base, url: url.trim(), ...(Object.keys(headerValues).length ? { headers: headerValues } : {}) },
      },
    ]
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const list = entries()
    if (typeof list === 'string') return setError(list)
    if (!server) {
      const clash = list.find((entry) => taken.includes(entry.name))
      if (clash) return setError(`There is already a server named ${clash.name}. Edit it instead.`)
    }
    setBusy(true)
    setError(null)
    try {
      let result: Result | null = null
      for (const entry of list) result = await api.saveMcpServer(project.id, entry.name, scope, entry.config)
      if (result) onSaved(result)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not save the server.'))
    } finally {
      setBusy(false)
    }
  }

  const modes: { id: Mode; label: string }[] = server
    ? [
        { id: 'stdio', label: 'Command (stdio)' },
        { id: 'http', label: 'URL (HTTP)' },
      ]
    : [
        { id: 'stdio', label: 'Command (stdio)' },
        { id: 'http', label: 'URL (HTTP)' },
        { id: 'json', label: 'Paste JSON' },
      ]
  const modeOrder = modes.map((item) => item.id).join('|')
  const tabsRef = useRef<HTMLDivElement>(null)
  const modeBodyRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useSlidingIndicator({ containerRef: tabsRef, activeKey: mode, layoutKey: modeOrder })
  const prevMode = useRef(mode)
  useLayoutEffect(() => {
    const prev = prevMode.current
    prevMode.current = mode
    if (prev === mode) return
    const order = modeOrder.split('|')
    playContentEnter(modeBodyRef.current, order.indexOf(mode) >= order.indexOf(prev) ? 1 : -1)
  }, [mode, modeOrder])

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle className="flex items-center justify-between gap-3">
          {server ? `Edit ${server.name}` : 'New MCP server'}
          {onBrowse ? (
            <Button type="button" variant="outline" size="sm" className="h-7 font-normal" onClick={onBrowse}>
              Browse servers
            </Button>
          ) : null}
        </DialogTitle>
        <DialogDescription>
          Saved to {scope === 'project' ? `${project.name}/.pi/mcp.json` : '~/.pi/agent/mcp.json'} and checked right
          away. A stdio server is a program this machine runs.
        </DialogDescription>
      </DialogHeader>

      <div ref={tabsRef} role="tablist" className="relative flex gap-1 rounded-(--radius-control) bg-muted p-0.5">
        <div
          ref={indicatorRef}
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 z-0 rounded-(--radius-control) bg-card opacity-0 shadow-xs"
        />
        {modes.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={mode === item.id}
            onClick={() => setMode(item.id)}
            className={cn(
              'relative z-1 h-7 flex-1 rounded-(--radius-control) px-2 text-[13px] transition-colors',
              mode === item.id ? 'font-medium' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor="mcp-name">Name</Label>
          <Input
            id="mcp-name"
            value={name}
            disabled={server !== null}
            placeholder={mode === 'json' ? 'Only for a single entry' : 'filesystem'}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="mcp-scope">Save for</Label>
          <select
            id="mcp-scope"
            value={scope}
            disabled={server !== null}
            onChange={(event) => setScope(event.target.value === 'project' ? 'project' : 'user')}
            className="h-8 rounded-md border border-input bg-transparent px-2 text-[13px] disabled:opacity-50"
          >
            <option value="user">Every project on this machine</option>
            <option value="project">Only {project.name}</option>
          </select>
        </div>
      </div>

      <div className="overflow-x-clip">
        <div ref={modeBodyRef} className="grid gap-4">
          {mode === 'stdio' ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="mcp-command">Command</Label>
                <Input
                  id="mcp-command"
                  value={command}
                  placeholder="npx"
                  className="font-mono"
                  spellCheck={false}
                  onChange={(event) => setCommand(event.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mcp-args">Arguments, one per line</Label>
                <Textarea
                  id="mcp-args"
                  value={args}
                  rows={3}
                  placeholder={'-y\n@modelcontextprotocol/server-filesystem\n.'}
                  className="font-mono"
                  spellCheck={false}
                  onChange={(event) => setArgs(event.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mcp-env">Environment, KEY=value per line</Label>
                <Textarea
                  id="mcp-env"
                  value={env}
                  rows={2}
                  placeholder="API_KEY=${MY_API_KEY}"
                  className="font-mono"
                  spellCheck={false}
                  onChange={(event) => setEnv(event.target.value)}
                />
              </div>
            </>
          ) : mode === 'http' ? (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="mcp-url">URL</Label>
                <Input
                  id="mcp-url"
                  value={url}
                  placeholder="https://mcp.example.com/mcp"
                  className="font-mono"
                  spellCheck={false}
                  onChange={(event) => setUrl(event.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mcp-headers">Headers, Name: value per line</Label>
                <Textarea
                  id="mcp-headers"
                  value={headers}
                  rows={2}
                  placeholder="Authorization: Bearer ${DOCS_TOKEN}"
                  className="font-mono"
                  spellCheck={false}
                  onChange={(event) => setHeaders(event.target.value)}
                />
                <p className="text-[12px] text-muted-foreground">Leave it empty for servers that sign in with OAuth.</p>
              </div>
            </>
          ) : (
            <div className="grid gap-1.5">
              <Label htmlFor="mcp-json">JSON from Claude Desktop, Cursor or VS Code</Label>
              <Textarea
                id="mcp-json"
                value={json}
                rows={8}
                placeholder={
                  '{\n  "mcpServers": {\n    "filesystem": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "."] }\n  }\n}'
                }
                className="font-mono text-[12px]"
                spellCheck={false}
                onChange={(event) => setJson(event.target.value)}
              />
            </div>
          )}

          {mode !== 'json' ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="grid gap-1.5">
                <Label htmlFor="mcp-description">Description (optional)</Label>
                <Input
                  id="mcp-description"
                  value={description}
                  placeholder="What it is for, in a sentence"
                  onChange={(event) => setDescription(event.target.value)}
                />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="mcp-exposure">Tools reach the model</Label>
                <select
                  id="mcp-exposure"
                  value={exposure}
                  onChange={(event) => setExposure(event.target.value as McpExposure)}
                  className="h-8 rounded-md border border-input bg-transparent px-2 text-[13px]"
                >
                  {EXPOSURES.map((item) => (
                    <option key={item.id} value={item.id} title={item.hint}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {error ? (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Checking…' : server ? 'Save' : 'Add server'}
        </Button>
      </DialogFooter>
    </form>
  )
}
