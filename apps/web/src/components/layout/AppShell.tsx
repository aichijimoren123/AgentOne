import { useState } from 'react'
import { ChatHeader } from '@/components/chat/ChatHeader'
import { ChatView } from '@/components/chat/ChatView'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { Sidebar } from '@/components/sidebar/Sidebar'
import { useHashRoute } from '@/hooks/use-hash-route'
import { useMediaQuery } from '@/hooks/use-media-query'
import { Toast } from './Toast'

/**
 * Two columns: chat history on the left, the conversation on the right.
 * On narrow screens the sidebar becomes a drawer over the chat.
 */
export function AppShell() {
  const route = useHashRoute()
  const isDesktop = useMediaQuery('(min-width: 768px)')
  const [desktopSidebar, setDesktopSidebar] = useState(true)
  const [mobileSidebar, setMobileSidebar] = useState(false)

  const sidebarOpen = isDesktop ? desktopSidebar : mobileSidebar
  const setSidebarOpen = isDesktop ? setDesktopSidebar : setMobileSidebar

  if (route.name === 'settings') {
    return (
      <>
        <SettingsPage section={route.section} />
        <Toast />
      </>
    )
  }

  return (
    <div className="flex h-dvh overflow-hidden">
      {sidebarOpen && !isDesktop ? (
        <div aria-hidden="true" className="fixed inset-0 z-30 bg-black/20" onClick={() => setMobileSidebar(false)} />
      ) : null}
      {sidebarOpen ? (
        <Sidebar
          className={isDesktop ? undefined : 'fixed inset-y-0 left-0 z-40 shadow-xl'}
          onCollapse={() => setSidebarOpen(false)}
          onNavigate={() => setMobileSidebar(false)}
        />
      ) : null}
      <main className="flex min-w-0 flex-1 flex-col">
        <ChatHeader sidebarOpen={sidebarOpen} onOpenSidebar={() => setSidebarOpen(true)} />
        <ChatView />
      </main>
      <Toast />
    </div>
  )
}
