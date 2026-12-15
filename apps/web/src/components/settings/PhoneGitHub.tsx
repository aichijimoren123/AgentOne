import { useState, type FormEvent } from 'react'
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
import { sourceLabel, useGitHubSettings, useTokenForm } from './github-data'
import { TokenNote } from './GitHubSection'
import { PhoneBarSlot } from './PhoneBarSlot'
import { usePhoneSheetNav } from './phone-sheet-nav'

/**
 * Settings → GitHub on a phone (DESIGN.md → Phone → Pull request): the account the token belongs to, Replace
 * Token, and Disconnect in red; with no token, Add Token. The token is a page of its own with one field and
 * Connect in the title bar.
 */
export function PhoneGitHub({ subpath }: { subpath: string }) {
  if (subpath === 'token') return <TokenPage />
  return <AccountPage />
}

function AccountPage() {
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
          <PhoneNavRow title="Add Token" onClick={() => nav.push('token', 'GitHub Token')} />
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
          <PhoneNavRow title="Replace Token" onClick={() => nav.push('token', 'Replace Token')} />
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

/** Paste a token: one field, Connect in the title bar, and the keyboard's Go connects too. Back on success. */
function TokenPage() {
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
