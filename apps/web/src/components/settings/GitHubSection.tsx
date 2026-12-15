import { useState, type FormEvent } from 'react'
import { Input } from '@/components/ui/input'
import { GitHubAvatar } from '@/components/pull-request/GitHubAvatar'
import { NEW_TOKEN_URL, sourceLabel, useGitHubSettings, useTokenForm } from './github-data'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'

/**
 * Settings → GitHub: the token this host reads pull requests with (a chat's View PR and its page). Pasted here,
 * checked with GitHub, kept on the host and never shown again; or set as `AGENT_DESK_GITHUB_TOKEN`.
 */
export function GitHubSection() {
  const { status, loadError, save, remove } = useGitHubSettings()
  const [replacing, setReplacing] = useState(false)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const form = useTokenForm(save, () => setReplacing(false))

  if (!status) {
    return (
      <SettingsGroup title="Account">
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
