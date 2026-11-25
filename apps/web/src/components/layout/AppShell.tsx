import { useEffect, useState } from 'react'
import { ChatHeader } from '@/components/chat/ChatHeader'
import { ChatView } from '@/components/chat/ChatView'
import { PluginsPage } from '@/components/plugins/PluginsPage'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { CodeReviewView } from '@/components/review/CodeReviewView'
import { Sidebar } from '@/components/sidebar/Sidebar'
import { SidePanel, type SidePanelTool } from '@/components/side-panel/SidePanel'
import { readStored, writeStored } from '@/lib/storage'
import { navigate, useHashRoute } from '@/hooks/use-hash-route'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useChat } from '@/state/chat-context'
import { Toast } from './Toast'
import { OfflineBanner } from '@/components/terminals/TerminalSwitcher'

const SIDE_PANEL_KEY = 'agent-desk.side-panel'

/**
 * Chat history on the left, the conversation in the middle, and an optional tool panel on the right.
 * On narrow screens both side columns become drawers over the chat.
 */
export function AppShell() {
  const route = useHashRoute()
  const { startNewChat } = useChat()
  const isDesktop = useMediaQuery('(min-width: 768px)')
  const [desktopSidebar, setDesktopSidebar] = useState(true)
  const [mobileSidebar, setMobileSidebar] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [desktopPanel, setDesktopPanel] = useState(() => readStored(SIDE_PANEL_KEY) === 'open')
  const [mobilePanel, setMobilePanel] = useState(false)
  const [panelTool, setPanelTool] = useState<SidePanelTool | null>(null)

  const sidebarOpen = isDesktop ? desktopSidebar : mobileSidebar
  const setSidebarOpen = isDesktop ? setDesktopSidebar : setMobileSidebar
  const panelOpen = isDesktop ? desktopPanel : mobilePanel
  const setPanelOpen = isDesktop ? setDesktopPanel : setMobilePanel

  useEffect(() => {
    writeStored(SIDE_PANEL_KEY, desktopPanel ? 'open' : 'closed')
  }, [desktopPanel])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey)) return
      const key = event.key.toLowerCase()

      // ⌘⌥B / Ctrl+Alt+B: toggle the right side panel (event.code, since ⌥ changes event.key on macOS)
      if (event.code === 'KeyB' && event.altKey && !event.shiftKey && route.name !== 'settings') {
        event.preventDefault()
        if (isDesktop) setDesktopPanel((open) => !open)
        else setMobilePanel((open) => !open)
        return
      }
      if (event.altKey) return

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
        if (route.name !== 'chat') navigate('')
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
        <ChatHeader
          sidebarOpen={sidebarOpen}
          onOpenSidebar={() => setSidebarOpen(true)}
          panelOpen={panelOpen}
          onOpenPanel={() => setPanelOpen(true)}
        />
        <OfflineBanner />
        {route.name === 'review' ? <CodeReviewView /> : route.name === 'plugins' ? <PluginsPage /> : <ChatView />}
      </main>
      {panelOpen && !isDesktop ? (
        <div aria-hidden="true" className="fixed inset-0 z-30 bg-black/20" onClick={() => setMobilePanel(false)} />
      ) : null}
      {panelOpen ? (
        <SidePanel
          className={isDesktop ? undefined : 'fixed inset-y-0 right-0 z-40 w-[min(420px,90vw)] shadow-xl'}
          tool={panelTool}
          onToolChange={setPanelTool}
          onCollapse={() => setPanelOpen(false)}
        />
      ) : null}
      <Toast />
    </div>
  )
}
