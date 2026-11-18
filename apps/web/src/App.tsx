import { AdminConfirmProvider } from '@/components/admin/AdminConfirmProvider'
import { AuthGate } from '@/components/auth/AuthGate'
import { AppShell } from '@/components/layout/AppShell'
import { AuthProvider } from '@/state/AuthProvider'
import { ChatProvider } from '@/state/ChatProvider'
import { EventsProvider } from '@/state/EventsProvider'
import { TerminalProvider } from '@/state/TerminalProvider'

export default function App() {
  return (
    <AuthProvider>
      <AdminConfirmProvider>
        <AuthGate>
          <TerminalProvider>
            <EventsProvider>
              <ChatProvider>
                <AppShell />
              </ChatProvider>
            </EventsProvider>
          </TerminalProvider>
        </AuthGate>
      </AdminConfirmProvider>
    </AuthProvider>
  )
}
