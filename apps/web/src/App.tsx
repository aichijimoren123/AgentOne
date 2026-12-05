import { AdminConfirmProvider } from '@/components/admin/AdminConfirmProvider'
import { AuthGate } from '@/components/auth/AuthGate'
import { HostsPage } from '@/components/hosts/HostsPage'
import { AppShell } from '@/components/layout/AppShell'
import { Toast } from '@/components/layout/Toast'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { useHashRoute } from '@/hooks/use-hash-route'
import { AuthProvider } from '@/state/AuthProvider'
import { ChatProvider } from '@/state/ChatProvider'
import { EventsProvider } from '@/state/EventsProvider'
import { TerminalProvider } from '@/state/TerminalProvider'
import { useTerminals } from '@/state/terminal-context'

function Workspace() {
  const { hub, current } = useTerminals()
  const route = useHashRoute()

  if (hub && !current) {
    if (route.name === 'settings') {
      return (
        <>
          <SettingsPage section={route.section} />
          <Toast />
        </>
      )
    }
    return (
      <>
        <HostsPage />
        <Toast />
      </>
    )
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
