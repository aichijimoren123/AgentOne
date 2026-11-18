import { useEffect, useState } from 'react'
import { ChatHeader } from '@/components/chat/ChatHeader'
import { ChatView } from '@/components/chat/ChatView'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { Sidebar } from '@/components/sidebar/Sidebar'
import { navigate, useHashRoute } from '@/hooks/use-hash-route'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useChat } from '@/state/chat-context'
import { Toast } from './Toast'
import { OfflineBanner } from '@/components/terminals/TerminalSwitcher'

/**
 * Two columns: chat history on the left, the conversation on the right.
 * On narrow screens the sidebar becomes a drawer over the chat.
 */
export function AppShell() {
  const route = useHashRoute()
  const { startNewChat } = useChat()
  const isDesktop = useMediaQuery('(min-width: 768px)')
  const [desktopSidebar, setDesktopSidebar] = useState(true)
  const [mobileSidebar, setMobileSidebar] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)

  const sidebarOpen = isDesktop ? desktopSidebar : mobileSidebar
  const setSidebarOpen = isDesktop ? setDesktopSidebar : setMobileSidebar

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return
      const key = event.key.toLowerCase()

      // ⌘B / Ctrl+B: toggle sidebar
      if (key === 'b' && !event.shiftKey && route.name !== 'settings') {
        event.preventDefault()
        if (isDesktop) setDesktopSidebar((open) => !open)
        else setMobileSidebar((open) => !open)
        return
      }

      // ⌘K / Ctrl+K: open sidebar and focus chat search
      if (key === 'k' && !event.shiftKey) {
        event.preventDefault()
        if (route.name === 'settings') navigate('')
        if (isDesktop) setDesktopSidebar(true)
        else setMobileSidebar(true)
        setSearchOpen(true)
        return
      }

      // ⌘⇧O / Ctrl+Shift+O: start a new chat
      if (key === 'o' && event.shiftKey) {
        event.preventDefault()
        if (route.name === 'settings') navigate('')
        startNewChat()
        setMobileSidebar(false)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isDesktop, route.name, startNewChat])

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
          searchOpen={searchOpen}
          onSearchOpenChange={setSearchOpen}
          onCollapse={() => setSidebarOpen(false)}
          onNavigate={() => setMobileSidebar(false)}
        />
      ) : null}
      <main className="flex min-w-0 flex-1 flex-col">
        <ChatHeader sidebarOpen={sidebarOpen} onOpenSidebar={() => setSidebarOpen(true)} />
        <OfflineBanner />
        <ChatView />
      </main>
      <Toast />
    </div>
  )
}
