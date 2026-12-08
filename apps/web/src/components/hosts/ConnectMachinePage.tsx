import type { ReactNode } from 'react'
import { LogOut, Monitor, Settings } from 'lucide-react'
import { Logo } from '@/components/brand/Logo'
import { AddTerminalForm } from '@/components/terminals/AddTerminalForm'
import { Button } from '@/components/ui/button'
import { navigate } from '@/hooks/use-hash-route'
import { useAuth } from '@/state/auth-context'
import { useTerminals } from '@/state/terminal-context'

const machineIcon =
  'flex size-9 shrink-0 items-center justify-center rounded-lg bg-shell text-foreground/70 ring-1 ring-inset ring-border'

/**
 * Phone page when the account has no host yet. A machine row offers Pair; the bind command
 * (`terminal join --code`) sits in the next section, the same command the host list generates.
 */
export function ConnectMachinePage() {
  const { me, logout } = useAuth()
  const { select } = useTerminals()
  const email = me?.user.email ?? 'Account'

  function focusPairForm() {
    document.getElementById('pair-command')?.scrollIntoView({ block: 'nearest' })
    const field = document.getElementById('host-bind-label')
    if (field instanceof HTMLElement) field.focus()
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-shell">
      <header className="flex min-h-14 shrink-0 items-center justify-between gap-2 px-2 pt-[env(safe-area-inset-top,0px)]">
        <div className="flex min-w-0 items-center gap-2.5">
          <Logo className="size-6 shrink-0" />
          <span className="truncate text-sm font-semibold tracking-tight text-foreground">Agent Desk</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            className="h-11 gap-1.5 px-2.5 text-[15px]"
            onClick={() => navigate('/settings')}
          >
            <Settings className="size-4" aria-hidden="true" />
            Settings
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="h-11 gap-1.5 px-2.5 text-[15px]"
            onClick={() => void logout()}
          >
            <LogOut className="size-4" aria-hidden="true" />
            Sign out
          </Button>
        </div>
      </header>

      <main
        style={{ viewTransitionName: 'vessel' }}
        className="min-h-0 flex-1 overflow-y-auto px-4 pt-5 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]"
      >
        <h1 className="px-1 text-xl font-semibold tracking-[-0.01em]">Connect a machine</h1>
        <p className="mt-1.5 px-1 text-[15px] leading-relaxed text-muted-foreground">
          The agent runs on your computer. This phone is for sending tasks and following along. Bind a machine with the
          one-time <code className="font-mono text-[13px] text-foreground">terminal join</code> command below — its chat
          history stays on that machine.
        </p>

        <section className="mt-6" aria-label="Hosts">
          <ul className="overflow-hidden rounded-(--radius-card) border bg-card shadow-(--shadow-float)">
            <li>
              <button
                type="button"
                aria-label="Pair a machine"
                onClick={focusPairForm}
                className="flex min-h-14 w-full items-center gap-3 px-3.5 py-2 text-left active:bg-foreground/12"
              >
                <span className={machineIcon}>
                  <Monitor className="size-4" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1 truncate text-[15px] font-medium text-foreground">No machine yet</span>
                <span
                  aria-hidden="true"
                  className="inline-flex h-8 shrink-0 items-center rounded-full bg-primary px-3 text-[13px] font-medium text-primary-foreground"
                >
                  Pair
                </span>
              </button>
            </li>
          </ul>
        </section>

        <section id="pair-command" className="mt-8 scroll-mt-4">
          <h2 className="px-1 text-[13px] font-medium text-muted-foreground">One command — macOS / Linux</h2>
          <div className="mt-2 rounded-(--radius-card) border bg-card p-4 shadow-(--shadow-float)">
            <p className="text-[13px] leading-relaxed text-muted-foreground">
              Run this on the computer, a server, or a VM. Signed in as {email}. When it connects, its chats open here.
            </p>
            <div className="mt-4">
              <AddTerminalForm onAdded={(terminal) => select(terminal.id)} />
            </div>
          </div>
        </section>

        <section className="mt-8" aria-labelledby="after-online">
          <h2 id="after-online" className="px-1 text-[13px] font-medium text-muted-foreground">
            After the machine is online
          </h2>
          <ol className="mt-2 divide-y divide-border overflow-hidden rounded-(--radius-card) border bg-card shadow-(--shadow-float)">
            <Step n={1}>It shows up in Hosts. Open it and you land in that machine's chats.</Step>
            <Step n={2}>Add a folder in the project picker on a new chat, or under Settings → General → Projects.</Step>
            <Step n={3}>In Settings → Models, add a provider. Then start a chat and send the first task.</Step>
          </ol>
          <Button
            type="button"
            variant="outline"
            className="mt-4 h-11 w-full bg-card"
            onClick={() => navigate('/settings/hosts')}
          >
            Settings → Hosts
          </Button>
        </section>
      </main>
    </div>
  )
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="flex min-h-14 items-center gap-3 px-3.5 py-3 text-[15px] leading-relaxed text-foreground">
      <span
        aria-hidden="true"
        className="flex size-6 shrink-0 items-center justify-center rounded-full bg-shell text-[12px] font-medium text-muted-foreground ring-1 ring-inset ring-border"
      >
        {n}
      </span>
      <span className="min-w-0">{children}</span>
    </li>
  )
}
