import type { FormEvent } from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { useMcpSignIn } from './mcp-sign-in-data'

/**
 * Signs in to an OAuth-protected MCP server without leaving the desk.
 *
 * The browser opens the authorization page. On a host behind a hub the provider sends the browser back
 * through the hub and the sign-in finishes by itself (docs/plan/mcp-oauth-hub-callback.md). Otherwise the
 * user pastes the address bar URL back; a browser that runs on this very machine skips the paste, because
 * the server listens on its own loopback, as `pi mcp login` does (docs/plan/plugins-and-models.md, D6).
 */
export function McpSignIn({
  projectId,
  name,
  onDone,
  onCancel,
}: {
  projectId?: string | null
  name: string
  onDone: () => void
  onCancel: () => void
}) {
  const signIn = useMcpSignIn(name, projectId ?? null, { openOnStart: true, onDone })
  const { phase } = signIn

  function paste(event: FormEvent) {
    event.preventDefault()
    void signIn.paste()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Sign in to {name}</DialogTitle>
        <DialogDescription>
          {phase.kind === 'waiting' && phase.mode === 'callback'
            ? 'Approve access on the page that opened. This finishes by itself; you can close that tab afterwards.'
            : 'Approve access in the browser, then paste the address it lands on back here. If that browser is on this machine, the page finishes by itself.'}
        </DialogDescription>
      </DialogHeader>

      {phase.kind === 'starting' ? (
        <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Spinner className="size-3.5" /> Asking {name} what it needs…
        </p>
      ) : phase.kind === 'waiting' && phase.mode === 'callback' ? (
        <div className="grid gap-3">
          <p className="flex items-center gap-2 text-[13px] text-muted-foreground" role="status">
            <Spinner className="size-3.5" /> Waiting for you to approve…
          </p>
          <Button
            type="button"
            variant="outline"
            className="justify-start"
            onClick={() => window.open(phase.authorizationUrl, '_blank', 'noopener')}
          >
            <ExternalLink className="size-4" aria-hidden="true" />
            Open the sign-in page again
          </Button>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel}>
              Cancel
            </Button>
          </DialogFooter>
        </div>
      ) : phase.kind === 'waiting' ? (
        <form className="grid gap-3" onSubmit={paste}>
          <Button
            type="button"
            variant="outline"
            className="justify-start"
            onClick={() => window.open(phase.authorizationUrl, '_blank', 'noopener')}
          >
            <ExternalLink className="size-4" aria-hidden="true" />
            Open the sign-in page again
          </Button>
          <div className="grid gap-1.5">
            <Label htmlFor="mcp-redirect">The address it lands on</Label>
            <Input
              id="mcp-redirect"
              value={signIn.pasted}
              autoFocus
              placeholder={phase.redirectUrl}
              spellCheck={false}
              className="font-mono text-[12px]"
              onChange={(event) => signIn.setPasted(event.target.value)}
            />
            <p className="text-[12px] text-muted-foreground">
              Usually a page that did not load, starting with{' '}
              <code className="font-mono text-[11.5px]">{phase.redirectUrl.split('?')[0]}</code>. Copy it from the
              address bar.
            </p>
          </div>
          {signIn.error ? (
            <p role="alert" className="text-[13px] text-destructive">
              {signIn.error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onCancel} disabled={signIn.busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={signIn.busy || !signIn.pasted.trim()}>
              {signIn.busy ? 'Finishing…' : 'Finish sign-in'}
            </Button>
          </DialogFooter>
        </form>
      ) : phase.kind === 'done' ? (
        <p className="text-[13px]">Signed in. The server connects again on its next check.</p>
      ) : (
        <>
          <p role="alert" className="rounded-lg bg-destructive/5 px-3 py-2 text-[13px] text-destructive">
            {phase.message}
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={onCancel}>
              Close
            </Button>
            <Button onClick={() => void signIn.retry()}>Try again</Button>
          </DialogFooter>
        </>
      )}
    </>
  )
}
