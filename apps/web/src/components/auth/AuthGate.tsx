import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/state/auth-context'
import { GateLayout } from './GateLayout'
import { LoginForm } from './LoginForm'

/** Renders the app only once this browser is signed in. */
export function AuthGate({ children }: { children: ReactNode }) {
  const { status, retry } = useAuth()

  switch (status) {
    case 'ready':
      return <>{children}</>
    case 'loading':
      return <GateLayout title="Agent Desk" description="Connecting…" />
    case 'offline':
      return (
        <GateLayout
          title="Can’t reach the server"
          description={
            <>
              Start it from the repo with{' '}
              <code className="font-mono text-[13px] text-foreground">bun run dev:server</code>, then try again.
            </>
          }
        >
          <Button type="button" className="mt-6 h-10 w-full" onClick={retry}>
            Try again
          </Button>
        </GateLayout>
      )
    case 'unauthenticated':
      return <LoginForm />
  }
}
