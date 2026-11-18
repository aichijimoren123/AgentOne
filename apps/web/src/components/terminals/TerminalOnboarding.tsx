import { GateLayout } from '@/components/auth/GateLayout'
import { AddTerminalForm } from './AddTerminalForm'

/** A hub with no terminals yet: chats need a machine to run on. */
export function TerminalOnboarding() {
  return (
    <GateLayout
      title="Add your first terminal"
      description="This hub only relays. Chats run on terminals: your Mac, a dev box, a server. Their history stays on them."
    >
      <div className="mt-6">
        <AddTerminalForm autoFocus />
      </div>
    </GateLayout>
  )
}
