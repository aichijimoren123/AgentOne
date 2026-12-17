import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  PhoneBarAction,
  PhoneButtonRow,
  PhoneConfirmSheet,
  PhoneFormNote,
  PhoneGroup,
  PhoneInfoRow,
  PhoneNavRow,
  PhonePage,
  PhoneWideFieldRow,
} from '@/components/mobile/phone-form'
import { GitHubAvatar } from '@/components/pull-request/GitHubAvatar'
import { errorMessage } from '@/api/client'
import { DeviceCodeText, DeviceFlowNote } from './GitHubDevice'
import { useGitHubDevice } from './github-device'
import {
  installationsLabel,
  sourceLabel,
  useGitHubAccount,
  useGitHubReturn,
  useGitHubRepos,
  useGitHubSettings,
  useTokenForm,
} from './github-data'
import { TokenNote } from './GitHubSection'
import { PhoneBarSlot } from './PhoneBarSlot'
import { usePhoneSheetNav } from './phone-sheet-nav'

/**
 * Settings → GitHub on a phone (DESIGN.md → Phone → Pull request): the account the token belongs to, Replace
 * Token, and Disconnect in red; with no token, Add Token. The token is a page of its own with one field and
 * Connect in the title bar.
 */
export function PhoneGitHub({ subpath }: { subpath: string }) {
  if (subpath === 'host/token') return <HostTokenPage />
  if (subpath === 'host') return <HostTokenAccountPage />
  if (subpath === 'connect') return <ConnectPage />
  return <AccountPage />
}

function AccountPage() {
  const nav = usePhoneSheetNav()
  const { account, disconnect, authorize, error: authorizeError } = useGitHubAccount()
  const returned = useGitHubReturn()
  const repos = useGitHubRepos(Boolean(account?.linked && !account.needsReconnect))
  /** Connect (or Reconnect): straight to GitHub and back when this desk can; else the page with a code. */
  const connect = () => (account?.web ? void authorize() : nav.push('connect', 'Connect GitHub'))
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function leave() {
    setBusy(true)
    try {
      await disconnect()
      setConfirming(false)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not disconnect.'))
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <PhonePage>
      <PhoneGroup
        label="Account"
        footer={
          !account?.available
            ? 'This desk has no GitHub App configured yet.'
            : account.web && !account.linked
              ? 'You approve it on GitHub and come straight back here.'
              : undefined
        }
      >
        {account?.linked ? (
          <PhoneInfoRow
            leading={<GitHubAvatar user={{ login: account.login ?? '', avatarUrl: account.avatarUrl }} size={32} />}
            title={account.login ?? 'Connected'}
            subtitle={installationsLabel(account)}
          />
        ) : account?.available ? (
          <PhoneButtonRow tone="action" onClick={connect}>
            Connect GitHub
          </PhoneButtonRow>
        ) : (
          <PhoneInfoRow title="Not available" subtitle="AGENT_DESK_GITHUB_APP_CLIENT_ID is not set." />
        )}
        {account?.linked && account.installUrl && !account.needsReconnect ? (
          <PhoneNavRow
            title="Manage Repositories"
            onClick={() => window.open(account.installUrl as string, '_blank', 'noopener,noreferrer')}
          />
        ) : null}
      </PhoneGroup>
      {returned || authorizeError ? <PhoneFormNote tone="error">{authorizeError ?? returned}</PhoneFormNote> : null}
      {account?.available && account.web && !account.linked ? (
        <PhoneGroup
          label="Use a Code"
          footer="If this browser cannot come back from GitHub, type a code on github.com instead."
        >
          <PhoneNavRow title="Use a Code Instead" onClick={() => nav.push('connect', 'Connect GitHub')} />
        </PhoneGroup>
      ) : null}
      {account?.needsReconnect ? (
        <>
          <PhoneFormNote tone="error">GitHub needs you to connect again.</PhoneFormNote>
          <PhoneGroup label="Reconnect">
            <PhoneNavRow title="Reconnect" onClick={connect} />
          </PhoneGroup>
        </>
      ) : null}
      {repos && repos.length > 0 ? (
        <PhoneGroup
          label="Repositories"
          footer="Pull requests show for repositories the GitHub App is installed on. This list checks again when you come back."
        >
          {repos.map((item) =>
            item.installed || !item.installUrl ? (
              <PhoneInfoRow
                key={item.repo}
                title={item.repo}
                subtitle={item.projects.join(', ')}
                value={item.installed ? 'Installed' : 'Not installed'}
              />
            ) : (
              <PhoneNavRow
                key={item.repo}
                title={item.repo}
                subtitle={item.projects.join(', ')}
                value="Install"
                onClick={() => window.open(item.installUrl as string, '_blank', 'noopener,noreferrer')}
              />
            ),
          )}
        </PhoneGroup>
      ) : null}
      {account?.linked ? (
        <PhoneGroup label="Disconnect">
          <PhoneButtonRow tone="destructive" onClick={() => setConfirming(true)}>
            Disconnect
          </PhoneButtonRow>
        </PhoneGroup>
      ) : null}
      <PhoneGroup label="This Host" footer="Only needed without a browser on the host, or for GitHub Enterprise.">
        <PhoneNavRow title="Use a Token Instead" onClick={() => nav.push('host', 'Host Token')} />
      </PhoneGroup>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
      <PhoneConfirmSheet
        open={confirming}
        onOpenChange={setConfirming}
        message="Chats will no longer show their pull requests until GitHub is connected again."
        action="Disconnect"
        busy={busy}
        onConfirm={() => void leave()}
      />
    </PhonePage>
  )
}

/** Settings → GitHub → Use a Token Instead: a token pasted on this host, and its Replace and Disconnect. */
function HostTokenAccountPage() {
  const nav = usePhoneSheetNav()
  const { status, loadError, remove } = useGitHubSettings()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (!status) {
    return <PhonePage>{loadError ? <PhoneFormNote tone="error">{loadError}</PhoneFormNote> : null}</PhonePage>
  }

  async function disconnect() {
    setBusy(true)
    setError(null)
    try {
      await remove()
      setConfirming(false)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not remove the token.'))
      setConfirming(false)
    } finally {
      setBusy(false)
    }
  }

  if (!status.connected) {
    return (
      <PhonePage>
        <PhoneGroup label="Token" footer={<TokenNote />}>
          <PhoneNavRow title="Add Token" onClick={() => nav.push('host/token', 'GitHub Token')} />
        </PhoneGroup>
      </PhonePage>
    )
  }

  return (
    <PhonePage>
      <PhoneGroup
        label="Account"
        footer={status.source === 'stored' ? <TokenNote /> : 'Change or remove it where it is set.'}
      >
        <PhoneInfoRow
          leading={<GitHubAvatar user={status.user} size={32} />}
          title={status.user?.login ?? 'Connected'}
          subtitle={sourceLabel(status)}
        />
        {status.source === 'stored' ? (
          <PhoneNavRow title="Replace Token" onClick={() => nav.push('host/token', 'Replace Token')} />
        ) : null}
      </PhoneGroup>
      {status.error ? <PhoneFormNote tone="error">{status.error}</PhoneFormNote> : null}

      {status.source === 'stored' ? (
        <PhoneGroup label="Disconnect">
          <PhoneButtonRow tone="destructive" onClick={() => setConfirming(true)}>
            Disconnect
          </PhoneButtonRow>
        </PhoneGroup>
      ) : null}
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}

      <PhoneConfirmSheet
        open={confirming}
        onOpenChange={setConfirming}
        message="Chats will no longer show their pull requests until a token is added again."
        action="Disconnect"
        busy={busy}
        onConfirm={() => void disconnect()}
      />
    </PhonePage>
  )
}

/** The code to type on github.com/login/device, and one button that copies it and opens that page. */
function ConnectPage() {
  const nav = usePhoneSheetNav()
  const { apply } = useGitHubAccount()
  // Linked: back to the account, which now shows it.
  const { view, begin } = useGitHubDevice((linked) => {
    apply(linked)
    nav.back()
  })
  // A code as the page opens: `begin` is stable for the page's life, so this runs once.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void begin()
  }, [begin])
  return (
    <PhonePage>
      <PhoneGroup title="Sign in with GitHub" footer="Nothing is changed on GitHub: the desk only reads pull requests.">
        <div className="flex min-h-16 flex-col justify-center gap-1.5 py-3">
          {view.start ? (
            <DeviceCodeText code={view.start.userCode} />
          ) : (
            <span className="text-body text-muted-foreground">Asking GitHub for a code…</span>
          )}
          <span role="status" className="text-footnote text-muted-foreground">
            <DeviceFlowNote view={view} />
          </span>
        </div>
        <PhoneButtonRow tone="action" onClick={view.open} disabled={!view.start}>
          {view.state === 'expired' || view.state === 'denied' ? 'Get a New Code' : 'Copy Code & Open GitHub'}
        </PhoneButtonRow>
      </PhoneGroup>
      <p className="px-1 text-footnote text-muted-foreground">
        Type or paste this code there, the way a TV app signs in. This page finishes on its own once GitHub confirms.
      </p>
    </PhonePage>
  )
}

/** Paste a token: one field, Connect in the title bar, and the keyboard's Go connects too. Back on success. */
function HostTokenPage() {
  const nav = usePhoneSheetNav()
  const { save } = useGitHubSettings()
  const form = useTokenForm(save, () => nav.back())

  function submit(event: FormEvent) {
    event.preventDefault()
    // A form inside a sheet: its submit must not reach a form further up the tree (DESIGN.md → Phone → Start in).
    event.stopPropagation()
    void form.submit()
  }

  return (
    <PhonePage>
      <PhoneBarSlot>
        <PhoneBarAction form="github-token" disabled={form.busy || !form.token.trim()}>
          {form.busy ? 'Checking…' : 'Connect'}
        </PhoneBarAction>
      </PhoneBarSlot>
      <form id="github-token" onSubmit={submit}>
        <PhoneGroup title="GitHub Token" footer={<TokenNote />}>
          <PhoneWideFieldRow
            type="password"
            value={form.token}
            autoFocus
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            placeholder="Paste the token"
            aria-label="GitHub token"
            className="font-mono placeholder:font-sans"
            onChange={(event) => form.setToken(event.target.value)}
          />
        </PhoneGroup>
      </form>
      {form.error ? <PhoneFormNote tone="error">{form.error}</PhoneFormNote> : null}
    </PhonePage>
  )
}
