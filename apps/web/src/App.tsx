import { AdminConfirmProvider } from '@/components/admin/AdminConfirmProvider'
import { AuthGate } from '@/components/auth/AuthGate'
import { HostsPage } from '@/components/hosts/HostsPage'
import { AppShell } from '@/components/layout/AppShell'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { useHashRoute } from '@/hooks/use-hash-route'
import { AuthProvider } from '@/state/AuthProvider'
import { ChatProvider } from '@/state/ChatProvider'
import { EventsProvider } from '@/state/EventsProvider'
import { TerminalProvider } from '@/state/TerminalProvider'
import { useTerminals } from '@/state/terminal-context'

export function Workspace() {
  const { hub, current } = useTerminals()
  const route = useHashRoute()

  // The hub shell (host list, hub settings) runs without a <ChatProvider>: chat notices
  // live in AppShell, which only mounts once a host is open.
  if (hub && !current) {
    if (route.name === 'settings') {
      return <SettingsPage section={route.section} />
    }
    return <HostsPage />
  }

  return (
    <ChatProvider key={current?.id ?? 'desk'}>
      <AppShell />
    </ChatProvider>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <AdminConfirmProvider>
        <AuthGate>
          <TerminalProvider>
            <EventsProvider>
              <Workspace />
            </EventsProvider>
          </TerminalProvider>
        </AuthGate>
      </AdminConfirmProvider>
    </AuthProvider>
  )
}
