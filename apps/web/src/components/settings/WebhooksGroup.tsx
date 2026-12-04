import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { copyText } from '@/lib/clipboard'
import { formatRelative } from '@/lib/time'
import { useChat } from '@/state/chat-context'
import { useServerEvents } from '@/state/events-context'
import type { Webhook } from '@/types'
import { Mono, RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

/**
 * Addresses outside services (CI, monitoring, a script) post events to. Each wakes one chat; the model
 * decides whether a delivery is worth saying. Making one needs an admin code from another device.
 */
export function WebhooksGroup() {
  const { sessions } = useChat()
  const [webhooks, setWebhooks] = useState<Webhook[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<{ webhook: Webhook; secret: string } | null>(null)

  const load = useCallback(() => {
    api
      .listWebhooks()
      .then((list) => {
        setWebhooks(list)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load webhooks.')))
  }, [])
  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'webhooks' || event.type === 'session-deleted' || event.type === 'hello') load()
  })

  async function act(id: string, action: () => Promise<unknown>, failure: string) {
    setBusy(id)
    setError(null)
    try {
      await action()
      load()
    } catch (reason) {
      setError(errorMessage(reason, failure))
    } finally {
      setBusy(null)
    }
  }

  return (
    <SettingsGroup
      title="Webhooks"
      footer="Post JSON to the address with the secret, as an HMAC signature (X-Hub-Signature-256: sha256=…, which GitHub sends) or as Authorization: Bearer <secret>. Outside services need to reach this machine, for example through a tunnel."
    >
      {created ? <CreatedWebhook created={created} onDone={() => setCreated(null)} /> : null}
      {webhooks === null && !error ? <SettingsRow label="Loading…" /> : null}
      {webhooks?.length === 0 && !creating && !created ? (
        <SettingsRow label={<span className="text-muted-foreground">No webhooks yet.</span>} />
      ) : null}
      {webhooks?.map((hook) => (
        <SettingsRow
          key={hook.id}
          label={hook.name}
          hint={
            <>
              Wakes “{hook.sessionTitle}” · {hook.useCount === 1 ? '1 delivery' : `${hook.useCount} deliveries`}
              {hook.lastUsedAt ? `, last ${formatRelative(hook.lastUsedAt)}` : ''} · secret …{hook.secretHint}
              {hook.urgent ? ' · goes out during quiet hours' : ''}
              <br />
              <Mono>{absolute(hook.path)}</Mono>
            </>
          }
        >
          <div className="flex items-center gap-2 sm:justify-end">
            {confirming === hook.id ? (
              <>
                <RowButton disabled={busy !== null} onClick={() => setConfirming(null)}>
                  Cancel
                </RowButton>
                <RowButton
                  className="border-destructive/30 text-destructive hover:bg-destructive-subtle hover:text-destructive"
                  disabled={busy !== null}
                  onClick={() => void act(hook.id, () => api.deleteWebhook(hook.id), 'Could not delete the webhook.')}
                >
                  Delete
                </RowButton>
              </>
            ) : (
              <>
                <RowButton
                  disabled={busy !== null}
                  title={hook.urgent ? 'Make it wait for quiet hours to end' : 'Let it through during quiet hours'}
                  onClick={() =>
                    void act(
                      hook.id,
                      () => api.updateWebhook(hook.id, { urgent: !hook.urgent }),
                      'Could not change the webhook.',
                    )
                  }
                >
                  {hook.urgent ? 'Not urgent' : 'Urgent'}
                </RowButton>
                <RowButton disabled={busy !== null} onClick={() => setConfirming(hook.id)}>
                  Delete
                </RowButton>
                <Switch
                  aria-label={`${hook.enabled ? 'Turn off' : 'Turn on'} ${hook.name}`}
                  checked={hook.enabled}
                  disabled={busy !== null}
                  onCheckedChange={(checked) =>
                    void act(
                      hook.id,
                      () => api.updateWebhook(hook.id, { enabled: checked }),
                      'Could not change the webhook.',
                    )
                  }
                />
              </>
            )}
          </div>
        </SettingsRow>
      ))}
      {creating ? (
        <NewWebhookForm
          sessions={sessions.map((session) => ({ id: session.id, title: session.title }))}
          onCancel={() => setCreating(false)}
          onCreated={(result) => {
            setCreating(false)
            setCreated(result)
            load()
          }}
        />
      ) : (
        <SettingsRow
          label={
            <RowButton disabled={sessions.length === 0} onClick={() => setCreating(true)}>
              New webhook
            </RowButton>
          }
          hint={sessions.length === 0 ? 'Start a chat first; a webhook wakes one chat.' : undefined}
        />
      )}
      {error ? (
        <SettingsRow
          label={
            <span role="alert" className="text-destructive">
              {error}
            </span>
          }
        />
      ) : null}
    </SettingsGroup>
  )
}

function NewWebhookForm({
  sessions,
  onCancel,
  onCreated,
}: {
  sessions: { id: string; title: string }[]
  onCancel: () => void
  onCreated: (result: { webhook: Webhook; secret: string }) => void
}) {
  const [sessionId, setSessionId] = useState(sessions[0]?.id ?? '')
  const [name, setName] = useState('')
  const [urgent, setUrgent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || !sessionId || busy) return
    setBusy(true)
    setError(null)
    try {
      onCreated(await api.createWebhook(sessionId, name.trim(), urgent))
    } catch (reason) {
      setError(errorMessage(reason, 'Could not create the webhook.'))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2.5 py-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          value={name}
          autoFocus
          maxLength={80}
          placeholder="Name, such as GitHub CI"
          aria-label="Webhook name"
          className="h-8 flex-1 bg-card"
          onChange={(event) => setName(event.target.value)}
        />
        <select
          value={sessionId}
          aria-label="Chat it wakes"
          className="h-8 min-w-0 rounded-(--radius-input) border border-input bg-card px-2 text-[13px] outline-none focus:border-foreground/25 sm:w-56"
          onChange={(event) => setSessionId(event.target.value)}
        >
          {sessions.map((session) => (
            <option key={session.id} value={session.id}>
              {session.title}
            </option>
          ))}
        </select>
      </div>
      <label className="flex items-center gap-2 text-[13px] text-foreground/80">
        <input type="checkbox" name="urgent" checked={urgent} onChange={(event) => setUrgent(event.target.checked)} />
        Urgent: its events go out during quiet hours
      </label>
      <div className="flex gap-2">
        <RowButton disabled={busy} onClick={onCancel}>
          Cancel
        </RowButton>
        <RowButton
          type="submit"
          disabled={busy || !name.trim() || !sessionId}
          className="border-transparent bg-foreground text-background hover:bg-foreground/85 hover:text-background"
        >
          {busy ? 'Creating…' : 'Create'}
        </RowButton>
      </div>
      {error ? (
        <p role="alert" className="text-[12px] text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  )
}

/** The one time the secret is shown, with a ready-to-run example. */
function CreatedWebhook({ created, onDone }: { created: { webhook: Webhook; secret: string }; onDone: () => void }) {
  const url = absolute(created.webhook.path)
  const example = `curl -X POST ${url} \\\n  -H 'Authorization: Bearer ${created.secret}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"title":"Deploy finished","status":"ok"}'`
  const [copied, setCopied] = useState<string | null>(null)
  const copy = (label: string, value: string) => {
    void copyText(value).then(() => setCopied(label))
  }
  return (
    <div className="flex flex-col gap-2 py-3">
      <div className="text-[13px]">“{created.webhook.name}” is ready. Copy the secret now; it is not shown again.</div>
      <div className="flex flex-col gap-1 text-[12px] text-muted-foreground">
        <span>Address</span>
        <Mono>{url}</Mono>
        <span className="mt-1">Secret</span>
        <Mono>{created.secret}</Mono>
        <span className="mt-1">Try it</span>
        <pre className="overflow-x-auto rounded-md bg-card p-2 font-mono text-[12px] text-foreground/80">{example}</pre>
      </div>
      <div className="flex gap-2">
        <RowButton onClick={() => copy('secret', created.secret)}>
          {copied === 'secret' ? 'Copied' : 'Copy secret'}
        </RowButton>
        <RowButton onClick={() => copy('example', example)}>
          {copied === 'example' ? 'Copied' : 'Copy example'}
        </RowButton>
        <RowButton onClick={onDone}>Done</RowButton>
      </div>
    </div>
  )
}

function absolute(path: string) {
  return `${window.location.origin}${path}`
}
