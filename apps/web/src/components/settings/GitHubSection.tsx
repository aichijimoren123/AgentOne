import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Input } from '@/components/ui/input'
import { GitHubAvatar } from '@/components/pull-request/GitHubAvatar'
import type { GitHubAccountStatus } from '@/types'
import { DeviceCodeText, DeviceFlowNote } from './GitHubDevice'
import { useGitHubDevice } from './github-device'
import {
  NEW_TOKEN_URL,
  installationsLabel,
  sourceLabel,
  useGitHubAccount,
  useGitHubReturn,
  useGitHubRepos,
  useGitHubSettings,
  useTokenForm,
} from './github-data'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

/**
 * Settings → GitHub: the token this host reads pull requests with (a chat's View PR and its page). Pasted here,
 * checked with GitHub, kept on the host and never shown again; or set as `AGENT_DESK_GITHUB_TOKEN`.
 */
export function GitHubSection() {
  const { account } = useGitHubAccount()
  const [host, setHost] = useState(false)
  const repos = useGitHubRepos(Boolean(account?.linked && !account.needsReconnect))
  return (
    <>
      {account ? <AccountGroup account={account} /> : null}
      {repos && repos.length > 0 ? (
        <SettingsGroup
          title="Repositories"
          footer="Pull requests show for repositories the GitHub App is installed on. This list checks again when you come back."
        >
          {repos.map((item) => (
            <SettingsRow key={item.repo} label={item.repo} hint={item.projects.join(', ')}>
              {item.installed ? (
                <span className="text-[13px] text-muted-foreground">Installed</span>
              ) : item.installUrl ? (
                <RowButton onClick={() => window.open(item.installUrl as string, '_blank', 'noopener,noreferrer')}>
                  Install
                </RowButton>
              ) : (
                <span className="text-[13px] text-muted-foreground">Not installed</span>
              )}
            </SettingsRow>
          ))}
        </SettingsGroup>
      ) : null}
      <SettingsGroup title="This Host">
        <SettingsRow label="Token" hint="Only needed without a browser on the host, or for GitHub Enterprise.">
          <RowButton onClick={() => setHost((value) => !value)}>{host ? 'Hide' : 'Use a Token'}</RowButton>
        </SettingsRow>
      </SettingsGroup>
      {host ? <HostTokenGroup /> : null}
    </>
  )
}

/** The account: connect with GitHub (a code typed on github.com), the account, and Disconnect. */
function AccountGroup({ account }: { account: GitHubAccountStatus }) {
  const { disconnect, apply, authorize, error: authorizeError } = useGitHubAccount()
  const { view, begin } = useGitHubDevice(apply)
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const returned = useGitHubReturn()
  // A code instead of going to GitHub: chosen, or the only way this desk has (no App secret).
  const [byCode, setByCode] = useState(false)
  const codeFlow = !account.web || byCode
  // With the code flow and no link, a code is fetched as the section opens: one tap left for the person. Once.
  const started = useRef(false)
  useEffect(() => {
    if (started.current || account.linked || !account.available || !codeFlow) return
    started.current = true
    void begin()
  }, [account.linked, account.available, codeFlow, begin])

  if (account.linked) {
    return (
      <SettingsGroup title="Account" footer={account.installUrl ? <InstallNote account={account} /> : undefined}>
        <SettingsRow
          label={
            <span className="flex items-center gap-2.5">
              <GitHubAvatar user={{ login: account.login ?? '', avatarUrl: account.avatarUrl }} size={22} />
              {account.login ?? 'Connected'}
            </span>
          }
          hint={
            account.needsReconnect ? (
              <span className="text-destructive">GitHub needs you to connect again.</span>
            ) : (
              installationsLabel(account)
            )
          }
        >
          <div className="flex gap-2 sm:justify-end">
            {account.needsReconnect ? (
              <RowButton onClick={() => void begin()}>Reconnect</RowButton>
            ) : account.installUrl ? (
              <RowButton onClick={() => window.open(account.installUrl as string, '_blank', 'noopener,noreferrer')}>
                Manage Repositories
              </RowButton>
            ) : null}
            {confirming ? (
              <>
                <RowButton onClick={() => setConfirming(false)}>Cancel</RowButton>
                <RowButton
                  onClick={() => {
                    setConfirming(false)
                    void disconnect().catch(() => setError('Could not disconnect.'))
                  }}
                  className="border-transparent bg-destructive text-destructive-foreground hover:bg-destructive/90 hover:text-destructive-foreground"
                >
                  Disconnect
                </RowButton>
              </>
            ) : (
              <RowButton onClick={() => setConfirming(true)}>Disconnect</RowButton>
            )}
          </div>
        </SettingsRow>
        {error ? (
          <p role="alert" className="pb-3 text-[12px] text-destructive">
            {error}
          </p>
        ) : null}
      </SettingsGroup>
    )
  }
  if (!account.available) {
    return (
      <SettingsGroup
        title="Account"
        footer="This desk has no GitHub App configured yet (AGENT_DESK_GITHUB_APP_CLIENT_ID)."
      >
        <SettingsRow label="Not available" />
      </SettingsGroup>
    )
  }
  if (!codeFlow) {
    return (
      <SettingsGroup title="Account" footer="You approve it on GitHub and come straight back here.">
        <SettingsRow label="GitHub" hint="Reads your chats’ pull requests as you. Nothing is changed on GitHub.">
          <div className="flex gap-2 sm:justify-end">
            <RowButton onClick={() => setByCode(true)}>Use a Code</RowButton>
            <RowButton
              onClick={() => void authorize()}
              className="border-transparent bg-foreground text-background hover:bg-foreground/85 hover:text-background"
            >
              Connect GitHub
            </RowButton>
          </div>
        </SettingsRow>
        {returned || authorizeError ? (
          <p role="alert" className="pb-3 text-[12px] text-destructive">
            {authorizeError ?? returned}
          </p>
        ) : null}
      </SettingsGroup>
    )
  }
  return (
    <SettingsGroup title="Account" footer="Type the code on github.com/login/device, the way a TV app signs in.">
      <SettingsRow label="GitHub" hint="Reads your chats’ pull requests as you. Nothing is changed on GitHub.">
        {view.start ? (
          <div className="flex flex-col gap-1 sm:items-end">
            <div className="flex items-center gap-3">
              <DeviceCodeText code={view.start.userCode} />
              <RowButton onClick={view.open}>{view.state === 'expired' ? 'Get a New Code' : 'Copy & Open'}</RowButton>
            </div>
            <span className="text-[12px] text-muted-foreground">
              <DeviceFlowNote view={view} />
            </span>
          </div>
        ) : (
          <RowButton onClick={() => void begin()}>Connect GitHub</RowButton>
        )}
      </SettingsRow>
    </SettingsGroup>
  )
}

function InstallNote({ account }: { account: GitHubAccountStatus }) {
  if (account.installations === 0) {
    return (
      <>
        The App is not installed on any repository yet.{' '}
        <a href={account.installUrl ?? undefined} target="_blank" rel="noreferrer" className="text-accent-blue">
          Install it
        </a>{' '}
        on the repositories whose pull requests the desk should see.
      </>
    )
  }
  return <>Pull requests show for repositories the GitHub App is installed on.</>
}

/** A token pasted on this host: checked with GitHub, kept on the host, never shown again. */
function HostTokenGroup() {
  const { status, loadError, save, remove } = useGitHubSettings()
  const [replacing, setReplacing] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const form = useTokenForm(save, () => setReplacing(false))

  if (!status) {
    return (
      <SettingsGroup title="This Host">
        <SettingsRow label={loadError ?? 'Loading…'} />
      </SettingsGroup>
    )
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    event.stopPropagation()
    void form.submit()
  }

  const showForm = !status.connected || replacing
  return (
    <SettingsGroup title="Account" footer={<TokenNote />}>
      {status.connected ? (
        <SettingsRow
          label={
            <span className="flex items-center gap-2.5">
              <GitHubAvatar user={status.user} size={22} />
              {status.user?.login ?? 'Connected'}
            </span>
          }
          hint={status.error ? <span className="text-destructive">{status.error}</span> : sourceLabel(status)}
        >
          {status.source === 'stored' ? (
            <div className="flex gap-2 sm:justify-end">
              {replacing ? null : <RowButton onClick={() => setReplacing(true)}>Replace</RowButton>}
              <RowButton
                onClick={() => {
                  setRemoveError(null)
                  void remove().catch(() => setRemoveError('Could not remove the token.'))
                }}
              >
                Disconnect
              </RowButton>
            </div>
          ) : null}
        </SettingsRow>
      ) : null}
      {showForm ? (
        <div className="py-3">
          <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              type="password"
              value={form.token}
              autoComplete="off"
              spellCheck={false}
              placeholder="github_pat_… or ghp_…"
              aria-label="GitHub token"
              className="h-8 min-w-0 flex-1 bg-card font-mono placeholder:font-sans md:text-[12.5px]"
              onChange={(event) => form.setToken(event.target.value)}
            />
            <div className="flex gap-2">
              {replacing ? (
                <RowButton disabled={form.busy} onClick={() => setReplacing(false)}>
                  Cancel
                </RowButton>
              ) : null}
              <RowButton
                type="submit"
                disabled={form.busy || !form.token.trim()}
                className="border-transparent bg-foreground text-background hover:bg-foreground/85 hover:text-background"
              >
                {form.busy ? 'Checking…' : 'Connect'}
              </RowButton>
            </div>
          </form>
          {form.error || removeError ? (
            <p role="alert" className="mt-1.5 text-[12px] text-destructive">
              {form.error ?? removeError}
            </p>
          ) : null}
        </div>
      ) : null}
    </SettingsGroup>
  )
}

/** How to make a token: shared by the desktop section and the phone page. */
export function TokenNote() {
  return (
    <>
      Chats on a branch with a pull request show View PR; the desk reads it with this token and never writes to GitHub.{' '}
      <a href={NEW_TOKEN_URL} target="_blank" rel="noreferrer" className="text-accent-blue">
        Create a fine-grained token
      </a>{' '}
      with read access to Pull requests on your repositories, or a classic token with the <code>repo</code> scope.
    </>
  )
}
