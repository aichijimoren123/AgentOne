import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ExternalLink, ShieldAlert, TriangleAlert } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { PhoneButtonRow, PhoneFieldRow, PhoneGroup, PhonePage } from '@/components/mobile/phone-form'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/ui/spinner'
import type { AgentPluginDetail, AgentPluginPreview } from '@/types'
import { SourceTag } from './parts'

function hookEventLabel(event: string): string {
  switch (event) {
    case 'SessionStart':
      return 'Runs on this terminal at the start of a chat'
    case 'UserPromptSubmit':
      return 'Runs on this terminal every time you send a message'
    case 'PreToolUse':
      return 'Runs on this terminal before every tool call'
    case 'PostToolUse':
      return 'Runs on this terminal after every tool call'
    case 'Stop':
      return 'Runs on this terminal when the agent finishes a turn'
    default:
      return `Runs on this terminal on every ${event}`
  }
}

export function AgentPluginPreviewBody({ preview }: { preview: AgentPluginPreview }) {
  const plugin = preview.plugin
  return (
    <div className="flex flex-col gap-3 text-[13px]">
      <div className="rounded-xl border border-border bg-card p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-medium">
              {plugin.displayName ?? plugin.name}
              {plugin.version ? (
                <span className="ml-2 text-[12px] text-muted-foreground">v{plugin.version}</span>
              ) : null}
            </p>
            {plugin.description ? (
              <p className="mt-0.5 text-[12px] text-muted-foreground">{plugin.description}</p>
            ) : null}
          </div>
          {preview.alreadyInstalled ? <SourceTag>Installed</SourceTag> : null}
        </div>
        <div className="mt-2 flex flex-wrap gap-3 text-[11.5px] text-muted-foreground">
          <span>{plugin.counts.skills} skills</span>
          <span>{plugin.counts.mcpServers} MCP servers</span>
          <span>{plugin.counts.hooks} hooks</span>
          {plugin.privacyPolicyUrl ? (
            <a
              href={plugin.privacyPolicyUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 underline hover:text-foreground"
            >
              Publisher’s privacy policy
              <ExternalLink className="size-3" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </div>

      {preview.alreadyInstalled ? (
        <p className="rounded-lg bg-warning-subtle px-3 py-2 text-[12px] text-warning">
          “{plugin.name}” is already installed. Open it in Plugins and use Update instead.
        </p>
      ) : null}

      {plugin.diagnostics.length > 0 ? (
        <ul className="flex flex-col gap-1 rounded-lg bg-destructive/5 px-3 py-2 text-[12px] text-destructive">
          {plugin.diagnostics.map((diag, idx) => (
            <li key={idx} className="flex gap-1.5">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
              <span>
                {diag.where ? `${diag.where}: ` : ''}
                {diag.message}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {plugin.hooks.length > 0 ? (
        <div className="rounded-xl border border-warning/40 bg-warning-subtle p-3.5">
          <div className="flex items-center gap-2 text-[12.5px] font-medium text-warning">
            <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
            Hooks run locally on this terminal
          </div>
          <p className="mt-1 text-[12px] text-muted-foreground">Review these scripts carefully before installing.</p>
          <ul className="mt-2 flex flex-col gap-2">
            {plugin.hooks.map((hook, idx) => (
              <li key={idx} className="rounded-lg border border-border-subtle bg-card px-2.5 py-2 text-[12px]">
                <p className="font-medium">{hookEventLabel(hook.event)}</p>
                <p className="mt-0.5 font-mono text-[11.5px] break-all text-muted-foreground">
                  {hook.command}
                  {hook.args.length ? ` ${hook.args.join(' ')}` : ''}
                </p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {plugin.mcpServers.length > 0 ? (
        <div className="rounded-xl border border-border bg-card p-3.5">
          <p className="text-[12px] font-medium text-muted-foreground">MCP servers</p>
          <ul className="mt-1.5 flex flex-col gap-1.5 text-[12px]">
            {plugin.mcpServers.map((server) => (
              <li key={server.name} className="flex flex-col">
                <span className="font-medium">
                  {server.name} ({server.transport})
                </span>
                <span className="font-mono text-[11.5px] break-all text-muted-foreground">
                  {server.transport === 'http'
                    ? server.url
                    : `${server.command ?? ''}${server.args?.length ? ` ${server.args.join(' ')}` : ''}`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {plugin.skills.length > 0 ? (
        <div className="rounded-xl border border-border bg-card p-3.5">
          <p className="text-[12px] font-medium text-muted-foreground">Skills</p>
          <ul className="mt-1.5 flex flex-col gap-1 text-[12px]">
            {plugin.skills.map((skill) => (
              <li key={skill.name}>
                <span className="font-medium">{skill.name}</span>
                {skill.description ? <span className="text-muted-foreground"> — {skill.description}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

export function AddAgentPlugin({
  phone,
  initialSource = '',
  onInstalled,
  onCancel,
}: {
  phone?: boolean
  initialSource?: string
  onInstalled: (plugin: AgentPluginDetail) => void
  onCancel: () => void
}) {
  const [source, setSource] = useState(initialSource)
  const [preview, setPreview] = useState<AgentPluginPreview | null>(null)
  const [loading, setLoading] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const autoPreviewed = useRef(false)

  async function previewValue(value: string) {
    if (!value.trim()) return
    setLoading(true)
    setError(null)
    setPreview(null)
    try {
      const result = await api.previewAgentPlugin(value.trim())
      setPreview(result)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not load that plugin.'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!initialSource.trim() || autoPreviewed.current) return
    autoPreviewed.current = true
    void previewValue(initialSource)
  }, [initialSource])

  function handlePreview(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation()
    void previewValue(source)
  }

  async function handleInstall() {
    if (!preview || !preview.ok || preview.alreadyInstalled) return
    setInstalling(true)
    setError(null)
    try {
      const result = await api.installAgentPlugin(preview.previewId)
      onInstalled(result.plugin)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not install this plugin.'))
    } finally {
      setInstalling(false)
    }
  }

  const canInstall = Boolean(preview && preview.ok && !preview.alreadyInstalled && !installing)
  const previewBody = preview ? <AgentPluginPreviewBody preview={preview} /> : null

  if (phone) {
    return (
      <PhonePage>
        <form onSubmit={handlePreview}>
          <PhoneGroup
            title="Source"
            footer="Enter a Git URL (https://… or git@…), github:owner/repo, or a local folder path on this machine."
          >
            <PhoneFieldRow
              label="Plugin"
              value={source}
              onChange={(event) => setSource(event.target.value)}
              placeholder="github:owner/repo or /path"
              autoFocus
            />
            <PhoneButtonRow onClick={() => void previewValue(source)} disabled={loading || !source.trim()}>
              {loading ? 'Checking…' : 'Preview plugin'}
            </PhoneButtonRow>
          </PhoneGroup>
          <button type="submit" hidden />
        </form>

        {error ? (
          <p role="alert" className="px-4 pt-3 text-footnote text-destructive">
            {error}
          </p>
        ) : null}

        {previewBody ? <div className="pt-4">{previewBody}</div> : null}

        {preview ? (
          <PhoneGroup>
            <PhoneButtonRow onClick={() => void handleInstall()} disabled={!canInstall}>
              {installing ? 'Installing…' : 'Install plugin'}
            </PhoneButtonRow>
          </PhoneGroup>
        ) : null}
      </PhonePage>
    )
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Install Agent Plugin</DialogTitle>
        <DialogDescription>
          Enter a Git repository URL, <code className="font-mono text-[12px]">github:owner/repo</code>, or a local
          folder on this machine.
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={handlePreview} className="flex gap-2">
        <Input
          aria-label="Plugin source"
          placeholder="github:owner/repo, https://…, or /path/to/plugin"
          value={source}
          onChange={(event) => setSource(event.target.value)}
          disabled={loading || installing}
          autoFocus
        />
        <Button type="submit" variant="outline" disabled={loading || installing || !source.trim()}>
          {loading ? <Spinner className="size-3.5" /> : 'Preview'}
        </Button>
      </form>

      {error ? (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      ) : null}

      <div className="max-h-[55dvh] overflow-y-auto pr-1">{previewBody}</div>

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={installing}>
          Cancel
        </Button>
        <Button type="button" onClick={() => void handleInstall()} disabled={!canInstall}>
          {installing ? <Spinner className="size-3.5" /> : 'Install'}
        </Button>
      </DialogFooter>
    </>
  )
}
