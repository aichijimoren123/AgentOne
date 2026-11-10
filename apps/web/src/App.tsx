import { AuthGate } from '@/components/auth/AuthGate'
import { AppShell } from '@/components/layout/AppShell'
import { AuthProvider } from '@/state/AuthProvider'
import { ChatProvider } from '@/state/ChatProvider'

export default function App() {
  return (
    <AuthProvider>
      <AuthGate>
        <ChatProvider>
          <AppShell />
        </ChatProvider>
      </AuthGate>
    </AuthProvider>
  )
}
