import { useCallback, useEffect, useRef, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'

type Phase =
  | { kind: 'starting' }
  | { kind: 'waiting'; id: string; authorizationUrl: string; redirectUrl: string }
  | { kind: 'done' }
  | { kind: 'failed'; message: string }

/**
 * Signs in to an OAuth-protected MCP server without leaving the desk.
 *
 * The browser opens the authorization page; after approving, the user pastes the address bar URL
 * back. A browser that runs on this very machine skips the paste: the server listens on its own
 * loopback, exactly as `pi mcp login` does, and the redirect lands there (docs/plan/plugins-and-models.md, D6).
 */
export function McpSignIn({
  projectId,
  name,
  onDone,
  onCancel,
}: {
  projectId: string
  name: string
  onDone: () => void
  onCancel: () => void
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'starting' })
  const [pasted, setPasted] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const closeStream = useRef<(() => void) | null>(null)
  // StrictMode mounts effects twice; the server would hand out a second authorization URL, so start once.
  const started = useRef(false)

  const start = useCallback(async () => {
    setPhase({ kind: 'starting' })
    setError(null)
    try {
      const started = await api.startMcpSignIn(projectId, name)
      // The server signs in by refreshing stored tokens: nothing to open.
      if (!started.authorizationUrl) return setPhase({ kind: 'done' })
      setPhase({
        kind: 'waiting',
        id: started.id,
        authorizationUrl: started.authorizationUrl,
        redirectUrl: started.redirectUrl,
      })
      window.open(started.authorizationUrl, '_blank', 'noopener')
    } catch (reason) {
      setPhase({ kind: 'failed', message: errorMessage(reason, 'Could not start the sign-in.') })
    }
  }, [projectId, name])

  useEffect(() => {
    if (started.current) return
    started.current = true
    void start()
    return () => closeStream.current?.()
  }, [start])

  // The sign-in finishes on the server: either its loopback callback answered or the pasted URL did.
  useEffect(() => {
    if (phase.kind !== 'waiting') return
    const source = new EventSource(api.mcpSignInStreamUrl(phase.id))
    source.addEventListener('status', (event) => {
      if (!(event instanceof MessageEvent)) return
      // `pending` carries the URLs again; `done` has no more to say; `failed` carries the reason.
      const status = JSON.parse(event.data) as {
        state?: 'pending' | 'done' | 'failed'
        error?: string
      }
      if (status.state === 'done') {
        closeStream.current?.()
        setPhase({ kind: 'done' })
      } else if (status.state === 'failed' || status.error) {
        closeStream.current?.()
        setPhase({ kind: 'failed', message: status.error ?? 'The sign-in failed.' })
      }
    })
    closeStream.current = () => source.close()
    return () => {
      source.close()
      closeStream.current = null
    }
  }, [phase])

  useEffect(() => {
    if (phase.kind === 'done') onDone()
  }, [phase, onDone])

  async function paste(event: React.FormEvent) {
    event.preventDefault()
    if (phase.kind !== 'waiting' || busy || !pasted.trim()) return
    setBusy(true)
    setError(null)
    try {
      await api.pasteMcpSignIn(phase.id, pasted.trim())
      setPasted('')
    } catch (reason) {
      setError(errorMessage(reason, 'That URL did not work.'))
    } finally {
      setBusy(false)
    }
  }

  function cancel() {
    if (phase.kind === 'waiting') void api.cancelMcpSignIn(phase.id).catch(() => {})
    onCancel()
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Sign in to {name}</DialogTitle>
        <DialogDescription>
          Approve access in the browser, then paste the address it lands on back here. If that browser is on this
          machine, the page finishes by itself.
        </DialogDescription>
      </DialogHeader>

      {phase.kind === 'starting' ? (
        <p className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <Spinner className="size-3.5" /> Asking {name} what it needs…
        </p>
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
              value={pasted}
              autoFocus
              placeholder={phase.redirectUrl}
              spellCheck={false}
              className="font-mono text-[12px]"
              onChange={(event) => setPasted(event.target.value)}
            />
            <p className="text-[12px] text-muted-foreground">
              Usually a page that did not load, starting with{' '}
              <code className="font-mono text-[11.5px]">{phase.redirectUrl.split('?')[0]}</code>. Copy it from the
              address bar.
            </p>
          </div>
          {error ? (
            <p role="alert" className="text-[13px] text-destructive">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={cancel} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !pasted.trim()}>
              {busy ? 'Finishing…' : 'Finish sign-in'}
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
            <Button variant="outline" onClick={cancel}>
              Close
            </Button>
            <Button onClick={() => void start()}>Try again</Button>
          </DialogFooter>
        </>
      )}
    </>
  )
}
