import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ShieldCheck } from 'lucide-react'
import { setAdminConfirmer, type AdminChallenge } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatCode, isCompleteCode } from '@/lib/one-time-code'

type Prompt = {
  challenge: AdminChallenge
  error: string | null
  resolve: (code: string | null) => void
}

/**
 * Answers the server's admin challenges for every request in the app. On another device an admin
 * action (revoke a device, later: install a plugin, add a model source) opens this dialog; the
 * code comes from the server terminal and approves only that one request.
 */
export function AdminConfirmProvider({ children }: { children: ReactNode }) {
  const [prompt, setPrompt] = useState<Prompt | null>(null)
  const [busy, setBusy] = useState(false)
  const [code, setCode] = useState('')
  const promptRef = useRef<Prompt | null>(null)

  useEffect(() => {
    setAdminConfirmer({
      ask: (challenge, error) =>
        new Promise((resolve) => {
          // Same challenge: the code was mistyped, keep it for correction. New challenge: new code.
          if (promptRef.current?.challenge.id !== challenge.id) setCode('')
          const next = { challenge, error, resolve }
          promptRef.current = next
          setPrompt(next)
          setBusy(false)
        }),
      done: () => {
        promptRef.current = null
        setPrompt(null)
        setBusy(false)
        setCode('')
      },
    })
    return () => setAdminConfirmer(null)
  }, [])

  function cancel() {
    const current = promptRef.current
    if (!current || busy) return
    current.resolve(null)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    const current = promptRef.current
    if (!current || busy || !isCompleteCode(code)) return
    setBusy(true)
    current.resolve(code)
  }

  return (
    <>
      {children}
      <Dialog
        open={prompt !== null}
        onOpenChange={(open) => {
          if (!open) cancel()
        }}
      >
        <DialogContent showCloseButton={false}>
          <form onSubmit={submit} className="grid gap-4">
            <DialogHeader>
              <div className="flex size-9 items-center justify-center rounded-full bg-warning-subtle text-warning ring-1 ring-inset ring-warning/20">
                <ShieldCheck className="size-4.5" aria-hidden="true" />
              </div>
              <DialogTitle>Confirm on the server</DialogTitle>
              <DialogDescription>
                This device is not the server machine, so this change needs the code just printed in the server
                terminal. It approves only this change.
              </DialogDescription>
            </DialogHeader>

            {prompt ? (
              <p className="rounded-lg bg-muted px-3 py-2 text-[13px] leading-snug">{prompt.challenge.operation}</p>
            ) : null}

            <div className="grid gap-1.5">
              <Label htmlFor="admin-code">
                Code from the terminal
              </Label>
              <Input
                id="admin-code"
                value={code}
                autoFocus
                autoCapitalize="characters"
                autoComplete="one-time-code"
                spellCheck={false}
                placeholder="K7M-2QP"
                aria-invalid={prompt?.error ? true : undefined}
                aria-describedby={prompt?.error ? 'admin-code-error' : undefined}
                className="h-10 font-mono text-base tracking-[0.18em]"
                onChange={(event) => setCode(formatCode(event.target.value))}
              />
              {prompt?.error ? (
                <p id="admin-code-error" role="alert" className="text-[13px] text-destructive">
                  {prompt.error}
                </p>
              ) : null}
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !isCompleteCode(code)}>
                {busy ? 'Checking…' : 'Confirm'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
