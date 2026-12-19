import { useEffect, useState } from 'react'
import { ExternalLink, RefreshCw, ShieldAlert, Trash2, TriangleAlert } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import {
  PhoneButtonRow,
  PhoneConfirmSheet,
  PhoneFormNote,
  PhoneGroup,
  PhoneInfoRow,
  PhonePage,
  PhoneSwitchRow,
} from '@/components/mobile/phone-form'
import { contentsLine, piServerName, stateLabel } from '@/components/settings/app-detail'
import {
  AppDetailHeader,
  HooksGroup,
  ServersGroup,
  SkillsGroup,
  type DetailServer,
} from '@/components/settings/app-detail-parts'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import type { AgentPluginDetail as DetailDTO, AgentPluginDiff, ConnectorPluginServer } from '@/types'
import { AgentPluginIcon } from './AgentPluginIcon'
import { SourceTag } from './parts'

export function AgentPluginDetail({
  name,
  phone,
  servers,
  onChanged,
  onUninstalled,
}: {
  name: string
  phone?: boolean
  /** How its MCP servers are doing, from the MCP probe (Settings → Apps has it); the page shows tools from it. */
  servers?: ConnectorPluginServer[]
  onChanged: () => void
  onUninstalled: () => void
}) {
  const [selected, setSelected] = useState<{ name: string; plugin: DetailDTO | null; error: string | null }>({
    name,
    plugin: null,
    error: null,
  })
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [updateDiff, setUpdateDiff] = useState<AgentPluginDiff | null>(null)
  const [confirmUninstall, setConfirmUninstall] = useState(false)
  const [keepData, setKeepData] = useState(true)

  useEffect(() => {
    let cancelled = false
    api
      .getAgentPlugin(name)
      .then((res) => {
        if (!cancelled) {
          setSelected({ name, plugin: res.plugin, error: null })
          setUpdateDiff(null)
          setActionError(null)
        }
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setSelected({ name, plugin: null, error: errorMessage(reason, 'Could not load plugin details.') })
        }
      })
    return () => {
      cancelled = true
    }
  }, [name])

  const loading = selected.name !== name || (selected.plugin === null && selected.error === null)
  const plugin = selected.name === name ? selected.plugin : null
  const error = actionError ?? (selected.name === name ? selected.error : null)
  const setPlugin = (next: DetailDTO) => setSelected({ name, plugin: next, error: null })
  const setError = setActionError

  async function toggleEnabled(enabled: boolean) {
    setBusy(true)
    setError(null)
    try {
      const res = await api.patchAgentPlugin(name, { enabled })
      setPlugin(res.plugin)
      onChanged()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not update plugin state.'))
    } finally {
      setBusy(false)
    }
  }

  async function toggleSkill(skillName: string, enabled: boolean) {
    if (!plugin) return
    setBusy(true)
    setError(null)
    const nextDisabled = plugin.skills.filter((s) => (s.name === skillName ? !enabled : !s.enabled)).map((s) => s.name)
    try {
      const res = await api.patchAgentPlugin(name, { disabledSkills: nextDisabled })
      setPlugin(res.plugin)
      onChanged()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not update skill state.'))
    } finally {
      setBusy(false)
    }
  }

  async function handleApprove() {
    setBusy(true)
    setError(null)
    try {
      const res = await api.approveAgentPlugin(name)
      setPlugin(res.plugin)
      onChanged()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not approve plugin changes.'))
    } finally {
      setBusy(false)
    }
  }

  async function handleUpdate() {
    setBusy(true)
    setError(null)
    try {
      const res = await api.updateAgentPlugin(name)
      setPlugin(res.plugin)
      setUpdateDiff(res.diff)
      onChanged()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not update this plugin.'))
    } finally {
      setBusy(false)
    }
  }

  async function handleUninstall() {
    setBusy(true)
    setError(null)
    try {
      await api.uninstallAgentPlugin(name, keepData)
      onUninstalled()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not uninstall this plugin.'))
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-8 text-[13px] text-muted-foreground">
        <Spinner className="size-4" /> Loading plugin…
      </div>
    )
  }

  if (!plugin) {
    return (
      <p role="alert" className="py-4 text-[13px] text-destructive">
        {error ?? 'Plugin not found.'}
      </p>
    )
  }

  const body = (
    <div className="flex flex-col gap-4 text-[13px]">
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}

      {plugin.pendingApproval ? (
        <div className="rounded-xl border border-warning/40 bg-warning-subtle p-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex gap-2">
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              <div>
                <p className="font-medium text-warning">Approval required</p>
                <p className="mt-0.5 text-[12px] text-muted-foreground">
                  Hooks or MCP servers changed in the latest update. The plugin stays paused until you approve them.
                </p>
              </div>
            </div>
            <Button size="sm" onClick={() => void handleApprove()} disabled={busy}>
              Approve
            </Button>
          </div>
        </div>
      ) : null}

      {updateDiff ? (
        <div className="rounded-xl border border-border bg-card p-3 text-[12px]">
          <p className="font-medium">Update summary</p>
          <ul className="mt-1 list-inside list-disc text-muted-foreground">
            {updateDiff.skillsAdded.length ? <li>Added skills: {updateDiff.skillsAdded.join(', ')}</li> : null}
            {updateDiff.skillsRemoved.length ? <li>Removed skills: {updateDiff.skillsRemoved.join(', ')}</li> : null}
            {updateDiff.mcpChanged ? <li>MCP server configuration changed</li> : null}
            {updateDiff.hooksChanged ? <li>Hook scripts or configuration changed</li> : null}
            {!updateDiff.skillsAdded.length &&
            !updateDiff.skillsRemoved.length &&
            !updateDiff.mcpChanged &&
            !updateDiff.hooksChanged ? (
              <li>Updated plugin files (no component changes)</li>
            ) : null}
          </ul>
        </div>
      ) : null}

      {plugin.diagnostics.length > 0 ? (
        <section>
          <p className="mb-1.5 text-[12px] font-medium text-muted-foreground">Diagnostics</p>
          <ul className="flex flex-col gap-1 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-[12px] text-destructive">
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
        </section>
      ) : null}

      {plugin.skills.length > 0 ? (
        <section>
          <p className="mb-1.5 text-[12px] font-medium text-muted-foreground">Skills ({plugin.skills.length})</p>
          <ul className="divide-y divide-border-subtle rounded-xl border border-border bg-card">
            {plugin.skills.map((skill) => (
              <li key={skill.name} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0">
                  <p className="font-medium">{skill.name}</p>
                  {skill.description ? (
                    <p className="mt-0.5 text-[12px] text-muted-foreground">{skill.description}</p>
                  ) : null}
                </div>
                <Switch
                  aria-label={`${skill.enabled ? 'Turn off' : 'Turn on'} skill ${skill.name}`}
                  checked={skill.enabled}
                  disabled={busy}
                  onCheckedChange={(checked) => void toggleSkill(skill.name, checked)}
                />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {plugin.mcpServers.length > 0 ? (
        <section>
          <p className="mb-1.5 text-[12px] font-medium text-muted-foreground">
            MCP servers ({plugin.mcpServers.length})
          </p>
          <ul className="divide-y divide-border-subtle rounded-xl border border-border bg-card">
            {plugin.mcpServers.map((server) => (
              <li key={server.name} className="px-3.5 py-2.5 text-[12.5px]">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{server.name}</span>
                  <SourceTag>{server.transport}</SourceTag>
                </div>
                <p className="mt-1 font-mono text-[11.5px] break-all text-muted-foreground">
                  {server.transport === 'http'
                    ? server.url
                    : `${server.command ?? ''}${server.args?.length ? ` ${server.args.join(' ')}` : ''}`}
                </p>
                {server.envKeys.length ? (
                  <p className="mt-1 text-[11.5px] text-muted-foreground">Env: {server.envKeys.join(', ')}</p>
                ) : null}
                {server.headerKeys.length ? (
                  <p className="mt-1 text-[11.5px] text-muted-foreground">Headers: {server.headerKeys.join(', ')}</p>
                ) : null}
                <ProbedTools probed={servers?.find((item) => item.name === piServerName(plugin.name, server.name))} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {plugin.hooks.length > 0 ? (
        <section>
          <p className="mb-1.5 text-[12px] font-medium text-muted-foreground">Hooks ({plugin.hooks.length})</p>
          <ul className="divide-y divide-border-subtle rounded-xl border border-border bg-card">
            {plugin.hooks.map((hook, idx) => (
              <li key={idx} className="px-3.5 py-2.5 text-[12.5px]">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{hook.event}</span>
                  {hook.failClosed ? <SourceTag>Fail-closed</SourceTag> : null}
                </div>
                <p className="mt-1 font-mono text-[11.5px] break-all text-muted-foreground">
                  {hook.command}
                  {hook.args.length ? ` ${hook.args.join(' ')}` : ''}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {plugin.recentFailures.length > 0 ? (
        <section>
          <p className="mb-1.5 text-[12px] font-medium text-muted-foreground">
            Recent hook failures ({plugin.recentFailures.length})
          </p>
          <ul className="flex max-h-40 flex-col gap-1.5 overflow-y-auto rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-[12px]">
            {plugin.recentFailures.map((fail, idx) => (
              <li key={idx}>
                <span className="font-medium text-destructive">
                  {fail.event} ({fail.reason})
                </span>{' '}
                <span className="text-muted-foreground">{new Date(fail.at).toLocaleTimeString()}</span>
                <p className="font-mono text-[11.5px] break-all text-muted-foreground">{fail.detail}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {plugin.author || plugin.homepage || plugin.repository || plugin.privacyPolicyUrl || plugin.license ? (
        <section className="rounded-xl border border-border bg-card p-3.5 text-[12px]">
          <p className="mb-1.5 font-medium text-muted-foreground">Publisher</p>
          <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5">
            {plugin.author?.name ? (
              <>
                <dt className="text-muted-foreground">Author</dt>
                <dd>{plugin.author.name}</dd>
              </>
            ) : null}
            {plugin.license ? (
              <>
                <dt className="text-muted-foreground">License</dt>
                <dd>{plugin.license}</dd>
              </>
            ) : null}
            {plugin.homepage ? (
              <>
                <dt className="text-muted-foreground">Homepage</dt>
                <dd>
                  <a
                    href={plugin.homepage}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 underline hover:text-foreground"
                  >
                    {plugin.homepage}
                    <ExternalLink className="size-3" aria-hidden="true" />
                  </a>
                </dd>
              </>
            ) : null}
            {plugin.repository ? (
              <>
                <dt className="text-muted-foreground">Repository</dt>
                <dd className="font-mono text-[11.5px] break-all">{plugin.repository}</dd>
              </>
            ) : null}
            {plugin.privacyPolicyUrl ? (
              <>
                <dt className="text-muted-foreground">Privacy</dt>
                <dd>
                  <a
                    href={plugin.privacyPolicyUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 underline hover:text-foreground"
                  >
                    Publisher’s privacy policy
                    <ExternalLink className="size-3" aria-hidden="true" />
                  </a>
                </dd>
              </>
            ) : null}
          </dl>
        </section>
      ) : null}
    </div>
  )

  if (phone) {
    const title = plugin.displayName ?? plugin.name
    const publisher = [plugin.version ? `v${plugin.version}` : null, plugin.author?.name ?? null]
      .filter(Boolean)
      .join(' · ')
    return (
      <PhonePage>
        <AppDetailHeader
          icon={plugin.hasIcon ? { kind: 'plugin', name: plugin.name } : null}
          name={title}
          publisher={publisher || null}
          description={plugin.description}
          contents={contentsLine(plugin.counts)}
        />
        {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}

        {plugin.pendingApproval ? (
          <PhoneGroup
            title="Needs Review"
            footer="Its hooks or MCP servers changed in the last update. It stays off until you approve them."
          >
            <PhoneButtonRow onClick={() => void handleApprove()} disabled={busy}>
              Approve Changes
            </PhoneButtonRow>
          </PhoneGroup>
        ) : null}

        {updateDiff ? (
          <PhoneGroup title="Last Update">
            {updateSummary(updateDiff).map((line) => (
              <PhoneInfoRow key={line} title={line} />
            ))}
          </PhoneGroup>
        ) : null}

        {plugin.diagnostics.length > 0 ? (
          <PhoneGroup title="Problems">
            {plugin.diagnostics.map((diag, index) => (
              <PhoneInfoRow
                key={index}
                title={<span className="text-destructive">{diag.message}</span>}
                subtitle={diag.where}
              />
            ))}
          </PhoneGroup>
        ) : null}

        <ServersGroup
          servers={plugin.mcpServers.map((server): DetailServer => {
            const probed = servers?.find((item) => item.name === piServerName(plugin.name, server.name))
            return {
              name: server.name,
              state: probed?.state ?? null,
              // A plugin's server cannot sign in from the desk yet (its OAuth is not wired up); say so
              // rather than leave a red dot with nothing to press.
              error:
                probed?.error ??
                (probed?.state === 'needs-auth' ? 'Signing in to a plugin’s MCP server is not supported yet.' : null),
              tools: probed?.tools ?? [],
              where:
                server.transport === 'http'
                  ? server.url
                  : `${server.command ?? ''}${server.args?.length ? ` ${server.args.join(' ')}` : ''}`,
            }
          })}
          footer="Tools that only read run without asking. The rest follow the chat's permissions."
        />

        <SkillsGroup
          skills={plugin.skills}
          busy={busy}
          onToggle={(skillName, enabled) => void toggleSkill(skillName, enabled)}
        />

        <HooksGroup hooks={plugin.hooks} />

        {plugin.recentFailures.length > 0 ? (
          <PhoneGroup title="Recent Hook Failures">
            {plugin.recentFailures.map((fail, index) => (
              <PhoneInfoRow
                key={index}
                title={<span className="text-destructive">{`${fail.event} · ${fail.reason}`}</span>}
                subtitle={<span className="font-mono break-all">{fail.detail}</span>}
              />
            ))}
          </PhoneGroup>
        ) : null}

        <PhoneGroup label="Use">
          <PhoneSwitchRow
            title="Turn On"
            subtitle={plugin.pendingApproval ? 'Approve the changes to turn it on.' : undefined}
            checked={plugin.enabled}
            disabled={busy || plugin.pendingApproval}
            onChange={(checked) => void toggleEnabled(checked)}
          />
          {plugin.source ? (
            <PhoneButtonRow onClick={() => void handleUpdate()} disabled={busy}>
              {busy ? 'Updating…' : 'Check for Updates'}
            </PhoneButtonRow>
          ) : null}
        </PhoneGroup>

        {plugin.license || plugin.homepage || plugin.repository || plugin.privacyPolicyUrl ? (
          <PhoneGroup title="About">
            {plugin.license ? <PhoneInfoRow title="License" value={plugin.license} /> : null}
            {plugin.repository ? (
              <PhoneInfoRow title="Repository" subtitle={<span className="break-all">{plugin.repository}</span>} />
            ) : null}
            {plugin.homepage ? <LinkRow title="Homepage" href={plugin.homepage} /> : null}
            {plugin.privacyPolicyUrl ? <LinkRow title="Privacy Policy" href={plugin.privacyPolicyUrl} /> : null}
            {plugin.termsOfServiceUrl ? <LinkRow title="Terms of Service" href={plugin.termsOfServiceUrl} /> : null}
          </PhoneGroup>
        ) : null}

        <PhoneGroup footer="Uninstalling removes its files. Keep its data to pick up where it left off if you install it again.">
          <PhoneSwitchRow title="Keep Plugin Data" checked={keepData} onChange={setKeepData} />
          <PhoneButtonRow tone="destructive" onClick={() => setConfirmUninstall(true)} disabled={busy}>
            Uninstall
          </PhoneButtonRow>
        </PhoneGroup>

        <PhoneConfirmSheet
          open={confirmUninstall}
          onOpenChange={setConfirmUninstall}
          message={`Uninstall "${title}"?`}
          action="Uninstall"
          busy={busy}
          onConfirm={() => void handleUninstall()}
        />
      </PhonePage>
    )
  }

  return (
    <>
      <DialogHeader>
        <div className="flex items-center gap-3">
          <AgentPluginIcon name={plugin.name} hasIcon={plugin.hasIcon} />
          <div className="min-w-0 flex-1">
            <DialogTitle className="flex items-center gap-2">
              {plugin.displayName ?? plugin.name}
              {plugin.version ? (
                <span className="text-[12px] font-normal text-muted-foreground">v{plugin.version}</span>
              ) : null}
            </DialogTitle>
            <DialogDescription>{plugin.description ?? plugin.name}</DialogDescription>
          </div>
          <Switch
            aria-label={`${plugin.enabled ? 'Turn off' : 'Turn on'} ${plugin.name}`}
            checked={plugin.enabled}
            disabled={busy || plugin.pendingApproval}
            onCheckedChange={(checked) => void toggleEnabled(checked)}
          />
        </div>
      </DialogHeader>

      <div className="max-h-[60dvh] overflow-y-auto pr-1">{body}</div>

      <DialogFooter className="flex-wrap items-center justify-between gap-2 sm:justify-between">
        {confirmUninstall ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
              <input
                type="checkbox"
                className="size-3.5 rounded border-input accent-primary"
                checked={keepData}
                onChange={(event) => setKeepData(event.target.checked)}
              />
              Keep plugin data
            </label>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setConfirmUninstall(false)} disabled={busy}>
                Keep it
              </Button>
              <Button variant="destructive" onClick={() => void handleUninstall()} disabled={busy}>
                Uninstall {plugin.name}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <Button variant="outline" onClick={() => setConfirmUninstall(true)} disabled={busy}>
              <Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />
              Uninstall
            </Button>
            {plugin.source ? (
              <Button variant="outline" onClick={() => void handleUpdate()} disabled={busy}>
                <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
                Update
              </Button>
            ) : null}
          </>
        )}
      </DialogFooter>
    </>
  )
}

/** How a plugin's MCP server is doing, and its tools, when Settings → Apps passed the probe result. */
function ProbedTools({ probed }: { probed: ConnectorPluginServer | undefined }) {
  if (!probed) return null
  return (
    <p className="mt-1 text-[11.5px]">
      <span className={probed.state === 'connected' ? 'text-success' : 'text-destructive'}>
        {stateLabel(probed.state)}
      </span>
      {probed.error ? <span className="text-destructive"> · {probed.error}</span> : null}
      {probed.tools.length ? (
        <span className="text-muted-foreground">
          {' '}
          · {probed.tools.length} tools: <span className="font-mono">{probed.tools.join(', ')}</span>
        </span>
      ) : null}
    </p>
  )
}

/** What the last update changed, one line each. */
function updateSummary(diff: AgentPluginDiff) {
  const lines = [
    diff.skillsAdded.length ? `Added skills: ${diff.skillsAdded.join(', ')}` : null,
    diff.skillsRemoved.length ? `Removed skills: ${diff.skillsRemoved.join(', ')}` : null,
    diff.mcpChanged ? 'MCP servers changed' : null,
    diff.hooksChanged ? 'Hooks changed' : null,
  ].filter((line): line is string => line !== null)
  return lines.length ? lines : ['Files updated; nothing it brings changed']
}

/** A row that opens a page on the publisher's site, in a new tab. */
function LinkRow({ title, href }: { title: string; href: string }) {
  return (
    <li className="group">
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="flex w-full items-stretch pl-4 transition-colors select-none active:bg-foreground/12 active:duration-0"
      >
        <span className="mr-4 flex min-h-12 min-w-0 flex-1 items-center gap-3 border-b border-border-subtle py-2.5 group-last:border-b-0">
          <span className="flex-1 text-body">{title}</span>
          <ExternalLink className="size-[18px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
        </span>
      </a>
    </li>
  )
}
