import { useState, type FormEvent } from 'react'
import * as api from '@/api/endpoints'
import {
  PhoneBarAction,
  PhoneButtonRow,
  PhoneCheckRow,
  PhoneConfirmSheet,
  PhoneCopyRow,
  PhoneFieldRow,
  PhoneFormNote,
  PhoneGroup,
  PhoneInfoRow,
  PhoneNavRow,
  PhoneNumberRow,
  PhonePage,
  PhoneSwitchRow,
  PhoneTimeRow,
} from '@/components/mobile/phone-form'
import { PhoneDoneButton } from '@/components/mobile/phone-controls'
import { chatRoutePath, navigate } from '@/hooks/use-hash-route'
import { useNow } from '@/hooks/use-now'
import { copyText } from '@/lib/clipboard'
import { formatRelative } from '@/lib/time'
import { useChat } from '@/state/chat-context'
import { useSettingsSheet } from '@/state/settings-sheet'
import type { Webhook } from '@/types'
import {
  DEFAULT_QUIET,
  PUSH_KINDS,
  scheduleFinished,
  scheduleNextLine,
  usePushSettings,
  useSchedules,
  useWakePolicy,
  useWebhooks,
  webhookExample,
  webhookUrl,
} from './background-data'
import { PhoneBarSlot } from './PhoneBarSlot'
import { usePhoneSheetNav } from './phone-sheet-nav'

/**
 * Background updates on a phone (DESIGN.md → Phone → Forms): the switches that matter most on the first page,
 * quiet hours and limits as rows with their values, and Notifications, Schedules, and Webhooks as rows that open
 * pages of their own. The long technical notes (signature headers) move to the page they are about.
 */
export function PhoneBackground({ subpath }: { subpath: string }) {
  const [page, id, rest] = subpath.split('/')
  if (page === 'notifications') return <NotificationsPage />
  if (page === 'schedules' && id) return <SchedulePage scheduleId={id} />
  if (page === 'schedules') return <SchedulesPage />
  if (page === 'webhooks' && id === 'new' && rest === 'chat') return <WebhookChatPage />
  if (page === 'webhooks' && id === 'new') return <NewWebhookPage />
  if (page === 'webhooks' && id) return <WebhookPage webhookId={id} />
  if (page === 'webhooks') return <WebhooksPage />
  return <BackgroundHome />
}

function BackgroundHome() {
  const nav = usePhoneSheetNav()
  const { policy, error, saving, save } = useWakePolicy()
  const push = usePushSettings()
  const { schedules } = useSchedules()
  const { webhooks } = useWebhooks()
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone

  if (!policy) {
    return (
      <PhonePage>
        <PhoneGroup label="Background updates">
          <PhoneInfoRow title={error ? <span className="text-destructive">{error}</span> : 'Loading…'} />
        </PhoneGroup>
      </PhonePage>
    )
  }

  const quiet = policy.quietHours
  return (
    <PhonePage>
      <PhoneGroup
        label="Speaking up"
        footer="When something happens in the background, the model decides whether it is worth telling you, in that chat. Mute a single chat from its menu."
      >
        <PhoneSwitchRow
          title="Let Chats Speak Up"
          checked={policy.enabled}
          disabled={saving}
          onChange={(checked) => void save({ enabled: checked })}
        />
      </PhoneGroup>

      <PhoneGroup label="Notifications and sources">
        <PhoneNavRow
          title="Notifications"
          value={push.state === null ? undefined : push.on ? 'On' : 'Off'}
          onClick={() => nav.push('notifications', 'Notifications')}
        />
        <PhoneNavRow
          title="Schedules"
          value={schedules ? String(schedules.length) : undefined}
          onClick={() => nav.push('schedules', 'Schedules')}
        />
        <PhoneNavRow
          title="Webhooks"
          value={webhooks ? String(webhooks.length) : undefined}
          onClick={() => nav.push('webhooks', 'Webhooks')}
        />
      </PhoneGroup>

      <PhoneGroup
        title="Quiet Hours"
        footer={`Updates wait until quiet hours end, then go out together. Times are in ${policy.timeZone}.`}
      >
        <PhoneSwitchRow
          title="Hold Updates"
          checked={quiet !== null}
          disabled={saving}
          onChange={(checked) => void save({ quietHours: checked ? DEFAULT_QUIET : null })}
        />
        {quiet ? (
          <>
            <PhoneTimeRow
              title="From"
              value={quiet.start}
              disabled={saving}
              onCommit={(start) => void save({ quietHours: { ...quiet, start } })}
            />
            <PhoneTimeRow
              title="Until"
              value={quiet.end}
              disabled={saving}
              onCommit={(end) => void save({ quietHours: { ...quiet, end } })}
            />
          </>
        ) : null}
        {browserZone && browserZone !== policy.timeZone ? (
          <PhoneButtonRow disabled={saving} onClick={() => void save({ timeZone: browserZone })}>
            Use {browserZone}
          </PhoneButtonRow>
        ) : null}
      </PhoneGroup>

      <PhoneGroup title="Limits" footer="Updates over a limit wait until there is room. Empty is no limit.">
        <PhoneNumberRow
          title="Per Chat, Per Hour"
          value={policy.maxPerChatPerHour}
          min={1}
          max={1000}
          emptyLabel="No limit"
          disabled={saving}
          onCommit={(value) => void save({ maxPerChatPerHour: value })}
        />
        <PhoneNumberRow
          title="All Chats, Per Day"
          value={policy.maxPerDay}
          min={1}
          max={1000}
          emptyLabel="No limit"
          disabled={saving}
          onCommit={(value) => void save({ maxPerDay: value })}
        />
      </PhoneGroup>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
    </PhonePage>
  )
}

/** This device: on or off, which kinds, and a test. */
function NotificationsPage() {
  const push = usePushSettings()
  const footer =
    push.state?.kind === 'unsupported'
      ? push.state.reason
      : push.state?.kind === 'denied'
        ? 'Notifications are blocked for this site. Allow them in the browser’s site settings, then come back.'
        : push.on
          ? 'You get a notification when a chat speaks up and no desk tab is in front.'
          : 'Get a system notification when a chat speaks up while the desk is in the background or closed.'

  return (
    <PhonePage>
      <PhoneGroup label="This device" footer={footer}>
        <PhoneSwitchRow
          title="Notifications on This Device"
          checked={push.on}
          disabled={push.busy || push.blocked}
          onChange={(checked) => void push.toggle(checked)}
        />
      </PhoneGroup>
      {push.on ? (
        <>
          <PhoneGroup title="Tell Me">
            {PUSH_KINDS.map((item) => (
              <PhoneSwitchRow
                key={item.kind}
                title={item.label}
                subtitle={item.hint}
                checked={push.events.includes(item.kind)}
                disabled={push.saving}
                onChange={(checked) => void push.keep(item.kind, checked)}
              />
            ))}
          </PhoneGroup>
          <PhoneGroup label="Test">
            <PhoneButtonRow disabled={push.busy} onClick={() => void push.test()}>
              {push.tested ? 'Test Sent' : 'Send a Test'}
            </PhoneButtonRow>
          </PhoneGroup>
        </>
      ) : null}
      {push.error ? <PhoneFormNote tone="error">{push.error}</PhoneFormNote> : null}
    </PhonePage>
  )
}

/** Every schedule, each a row that opens its page. */
function SchedulesPage() {
  const nav = usePhoneSheetNav()
  const { schedules, error } = useSchedules()
  const now = useNow(30_000)

  return (
    <PhonePage>
      <PhoneGroup
        label="Schedules"
        footer="Ask the agent in a chat to remind you or check something later, like “remind me every weekday at 9 to review PRs”."
      >
        {schedules === null && !error ? <PhoneInfoRow title="Loading…" /> : null}
        {schedules?.length === 0 ? (
          <PhoneInfoRow title={<span className="text-muted-foreground">None yet</span>} />
        ) : null}
        {schedules?.map((schedule) => (
          <PhoneNavRow
            key={schedule.id}
            title={schedule.note}
            subtitle={scheduleNextLine(schedule, now)}
            value={schedule.enabled ? undefined : scheduleFinished(schedule) ? 'Done' : 'Paused'}
            onClick={() => nav.push(`schedules/${schedule.id}`, 'Schedule')}
          />
        ))}
      </PhoneGroup>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
    </PhonePage>
  )
}

/** One schedule: what and when, its chat, on or off, Run Now, and a red Delete. */
function SchedulePage({ scheduleId }: { scheduleId: string }) {
  const nav = usePhoneSheetNav()
  const { openSession } = useChat()
  const { schedules, error, busy, act } = useSchedules()
  const now = useNow(30_000)
  const [confirming, setConfirming] = useState(false)
  const [ran, setRan] = useState(false)
  const schedule = schedules?.find((item) => item.id === scheduleId)

  if (!schedules) return <PhonePage>{null}</PhonePage>
  if (!schedule) return <Gone what="schedule" />

  return (
    <PhonePage>
      <PhoneGroup
        label="Schedule"
        footer={schedule.command ? 'It runs a command and speaks up only if the result needs you.' : undefined}
      >
        <PhoneInfoRow title={schedule.note} subtitle={schedule.description} />
        <PhoneInfoRow title="Next" value={scheduleNextLine(schedule, now).replace(/^Next /, '')} />
        {schedule.command ? (
          <PhoneInfoRow
            title="Command"
            subtitle={<span className="font-mono break-all">{schedule.command.split('\n')[0]}</span>}
          />
        ) : null}
        {schedule.urgent ? <PhoneInfoRow title="During Quiet Hours" value="Goes out" /> : null}
      </PhoneGroup>

      <PhoneGroup label="Chat">
        <PhoneNavRow
          title="Chat"
          value={schedule.sessionTitle}
          onClick={() => {
            useSettingsSheet.getState().close()
            openSession(schedule.sessionId)
            navigate(chatRoutePath())
          }}
        />
      </PhoneGroup>

      <PhoneGroup label="Controls">
        <PhoneSwitchRow
          title="On"
          checked={schedule.enabled}
          disabled={busy !== null || scheduleFinished(schedule)}
          onChange={(checked) =>
            void act(schedule.id, () => api.setScheduleEnabled(schedule.id, checked), 'Could not change the schedule.')
          }
        />
        <PhoneButtonRow
          disabled={busy !== null || !schedule.enabled}
          onClick={() =>
            void act(
              schedule.id,
              async () => {
                await api.runSchedule(schedule.id)
                setRan(true)
              },
              'Could not run the schedule.',
            )
          }
        >
          {ran ? 'Sent to the Chat' : 'Run Now'}
        </PhoneButtonRow>
      </PhoneGroup>

      <PhoneGroup label="Delete">
        <PhoneButtonRow tone="destructive" onClick={() => setConfirming(true)}>
          Delete Schedule
        </PhoneButtonRow>
      </PhoneGroup>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}

      <PhoneConfirmSheet
        open={confirming}
        onOpenChange={setConfirming}
        message={`“${schedule.note}” stops for good. The agent can set up another when asked.`}
        action="Delete Schedule"
        busy={busy !== null}
        onConfirm={() => {
          void act(schedule.id, () => api.deleteSchedule(schedule.id), 'Could not delete the schedule.').then(
            (done) => {
              setConfirming(false)
              if (done) nav.back()
            },
          )
        }}
      />
    </PhonePage>
  )
}

/**
 * The new webhook being filled in. Outside the page, so choosing its chat (a page of its own) and coming back
 * keeps what was typed; the list starts a fresh one.
 */
let webhookDraft = { name: '', sessionId: '', urgent: false }

/** Every webhook, each a row that opens its page, and New Webhook. */
function WebhooksPage() {
  const nav = usePhoneSheetNav()
  const { sessions } = useChat()
  const { webhooks, error } = useWebhooks()

  return (
    <PhonePage>
      <PhoneGroup
        label="Webhooks"
        footer={
          sessions.length === 0
            ? 'Start a chat first; a webhook wakes one chat.'
            : 'Outside services (CI, monitoring, a script) post events to a webhook, and it wakes one chat.'
        }
      >
        {webhooks === null && !error ? <PhoneInfoRow title="Loading…" /> : null}
        {webhooks?.map((hook) => (
          <PhoneNavRow
            key={hook.id}
            title={hook.name}
            subtitle={`Wakes “${hook.sessionTitle}”`}
            value={hook.enabled ? undefined : 'Off'}
            onClick={() => nav.push(`webhooks/${hook.id}`, hook.name)}
          />
        ))}
        <PhoneButtonRow
          disabled={sessions.length === 0}
          onClick={() => {
            webhookDraft = { name: '', sessionId: sessions[0]?.id ?? '', urgent: false }
            nav.push('webhooks/new', 'New Webhook')
          }}
        >
          New Webhook
        </PhoneButtonRow>
      </PhoneGroup>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
    </PhonePage>
  )
}

const SIGNATURE_NOTE =
  'Post JSON with the secret, as an HMAC signature (X-Hub-Signature-256: sha256=…, which GitHub sends) or as Authorization: Bearer <secret>. Outside services need to reach this machine, for example through a tunnel.'

/** One webhook: its address, deliveries, on or off, urgent, and a red Delete. */
function WebhookPage({ webhookId }: { webhookId: string }) {
  const nav = usePhoneSheetNav()
  const { webhooks, error, busy, act } = useWebhooks()
  const [confirming, setConfirming] = useState(false)
  const hook = webhooks?.find((item) => item.id === webhookId)

  if (!webhooks) return <PhonePage>{null}</PhonePage>
  if (!hook) return <Gone what="webhook" />

  const update = (changes: Partial<Pick<Webhook, 'enabled' | 'urgent'>>) =>
    void act(hook.id, () => api.updateWebhook(hook.id, changes), 'Could not change the webhook.')

  return (
    <PhonePage>
      <PhoneGroup label="Address" footer={SIGNATURE_NOTE}>
        <PhoneCopyRow
          title="Address"
          value={webhookUrl(hook.path)}
          onCopy={() => void copyText(webhookUrl(hook.path))}
        />
        <PhoneInfoRow title="Secret" value={`…${hook.secretHint}`} />
      </PhoneGroup>

      <PhoneGroup label="Deliveries">
        <PhoneInfoRow title="Wakes" value={hook.sessionTitle} />
        <PhoneInfoRow
          title="Deliveries"
          value={`${hook.useCount}${hook.lastUsedAt ? `, last ${formatRelative(hook.lastUsedAt)}` : ''}`}
        />
      </PhoneGroup>

      <PhoneGroup label="Controls" footer="Urgent events go out during quiet hours.">
        <PhoneSwitchRow
          title="On"
          checked={hook.enabled}
          disabled={busy !== null}
          onChange={(enabled) => update({ enabled })}
        />
        <PhoneSwitchRow
          title="Urgent"
          checked={hook.urgent}
          disabled={busy !== null}
          onChange={(urgent) => update({ urgent })}
        />
      </PhoneGroup>

      <PhoneGroup label="Delete">
        <PhoneButtonRow tone="destructive" onClick={() => setConfirming(true)}>
          Delete Webhook
        </PhoneButtonRow>
      </PhoneGroup>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}

      <PhoneConfirmSheet
        open={confirming}
        onOpenChange={setConfirming}
        message={`Services posting to “${hook.name}” get an error from now on.`}
        action="Delete Webhook"
        busy={busy !== null}
        onConfirm={() => {
          void act(hook.id, () => api.deleteWebhook(hook.id), 'Could not delete the webhook.').then((done) => {
            setConfirming(false)
            if (done) nav.back()
          })
        }}
      />
    </PhonePage>
  )
}

/**
 * A new webhook: a name, the chat it wakes (a choice list), and Urgent; Create in the title bar. Then the one time
 * the secret shows, with Copy, on the same page.
 */
function NewWebhookPage() {
  const { sessions } = useChat()
  const { reload } = useWebhooks()
  const [draft, setDraft] = useState(webhookDraft)
  const { name, urgent } = draft
  const sessionId = draft.sessionId || sessions[0]?.id || ''
  const update = (changes: Partial<typeof draft>) => {
    webhookDraft = { ...draft, ...changes }
    setDraft(webhookDraft)
  }
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<{ webhook: Webhook; secret: string } | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const nav = usePhoneSheetNav()

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim() || !sessionId || busy) return
    setBusy(true)
    setError(null)
    try {
      setCreated(await api.createWebhook(sessionId, name.trim(), urgent))
      reload()
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? reason.message : 'Could not create the webhook.')
    } finally {
      setBusy(false)
    }
  }

  if (created) {
    const url = webhookUrl(created.webhook.path)
    const copy = (label: string, value: string) => void copyText(value).then(() => setCopied(label))
    return (
      <PhonePage>
        <PhoneBarSlot>
          <PhoneDoneButton data-bar-action="" onClick={() => nav.back()} />
        </PhoneBarSlot>
        <PhoneGroup title={`“${created.webhook.name}” is ready`} footer="Copy the secret now; it is not shown again.">
          <PhoneCopyRow title="Address" value={url} onCopy={() => copy('address', url)} />
          <PhoneCopyRow title="Secret" value={created.secret} onCopy={() => copy('secret', created.secret)} />
        </PhoneGroup>
        <PhoneGroup label="Example" footer={SIGNATURE_NOTE}>
          <PhoneButtonRow onClick={() => copy('example', webhookExample(url, created.secret))}>
            {copied === 'example' ? 'Copied' : 'Copy a curl Example'}
          </PhoneButtonRow>
        </PhoneGroup>
        {copied && copied !== 'example' ? <PhoneFormNote tone="success">Copied the {copied}.</PhoneFormNote> : null}
      </PhonePage>
    )
  }

  return (
    <PhonePage>
      <PhoneBarSlot>
        <PhoneBarAction form="new-webhook" disabled={busy || !name.trim() || !sessionId}>
          {busy ? 'Creating…' : 'Create'}
        </PhoneBarAction>
      </PhoneBarSlot>
      <form id="new-webhook" onSubmit={(event) => void submit(event)}>
        <PhoneGroup label="Webhook">
          <PhoneFieldRow
            label="Name"
            value={name}
            autoFocus
            maxLength={80}
            enterKeyHint="done"
            placeholder="GitHub CI"
            onChange={(event) => update({ name: event.target.value })}
          />
          <PhoneNavRow
            title="Wakes"
            value={sessions.find((session) => session.id === sessionId)?.title ?? 'Choose'}
            onClick={() => nav.push('webhooks/new/chat', 'Chat It Wakes')}
          />
        </PhoneGroup>
        <PhoneGroup label="Urgent" footer="Urgent events go out during quiet hours.">
          <PhoneSwitchRow title="Urgent" checked={urgent} onChange={(checked) => update({ urgent: checked })} />
        </PhoneGroup>
      </form>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
    </PhonePage>
  )
}

/** The chat a new webhook wakes: a choice list; choosing goes back to the form. */
function WebhookChatPage() {
  const nav = usePhoneSheetNav()
  const { sessions } = useChat()
  const current = webhookDraft.sessionId || sessions[0]?.id
  return (
    <PhonePage>
      <PhoneGroup label="Chats">
        {sessions.map((session) => (
          <PhoneCheckRow
            key={session.id}
            title={session.title}
            selected={session.id === current}
            onClick={() => {
              webhookDraft = { ...webhookDraft, sessionId: session.id }
              nav.back()
            }}
          />
        ))}
      </PhoneGroup>
    </PhonePage>
  )
}

function Gone({ what }: { what: string }) {
  return (
    <PhonePage>
      <p className="py-10 text-center text-subhead text-muted-foreground">This {what} is no longer here.</p>
    </PhonePage>
  )
}
