import { memo, Suspense, useMemo, useState, type Ref, type RefObject } from 'react'
import { ArrowLeft, FolderOpen, PanelRight } from 'lucide-react'
import * as api from '@/api/endpoints'
import { IconButton } from '@/components/common/IconButton'
import { useOpenTerminal } from '@/hooks/use-open-terminal'
import { lazyNamed } from '@/lib/lazy'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { useCan } from '@/state/runtimes'
import { panelKey, panelScopeOf, emptyPanel, useSidePanel, type PanelTool } from '@/state/side-panel-store'
import { useShells } from '@/state/shell-store'
import { useTerminals } from '@/state/terminal-context'
import type { Project, Session } from '@/types'
import { CloseTerminalDialog } from './CloseTerminalDialog'
import { FilesTab } from './FilesTab'
import { PanelTabs } from './PanelTabs'
import { CHAT_TOOLS, TOOLS } from './tools'
import { SideChatTab } from './SideChatTab'

// The diff viewer (@pierre/diffs) and the terminal (xterm) are heavy; load each on first use.
const ChangesTab = lazyNamed(() => import('./changes/ChangesTab'), 'ChangesTab')
const TerminalTab = lazyNamed(() => import('./TerminalTab'), 'TerminalTab')

type SidePanelProps = {
  ref?: Ref<HTMLElement>
  className?: string
  /** The project of the chat on screen; the panel shows its tabs. */
  project: Project | null
  isDesktop: boolean
  maximized?: boolean
  onToggleMaximize?: () => void
  closeButtonRef?: RefObject<HTMLButtonElement | null>
  onCollapse: () => void
}

/**
 * The panel's content below the tab row. On desktop the whole panel sits inside the main vessel, so tab row and
 * content share its white; on a phone the panel is a full-screen page, the tab row stays on the tray, and the content is full-bleed white.
 */
const CONTENT = 'flex min-h-0 flex-1 flex-col overflow-hidden bg-background'

/**
 * Right-hand panel beside the chat. With no tabs it is a launcher for the tools in `TOOLS`; each opens
 * as a tab. With tabs, the + beside them offers the same tools as a menu. Every project keeps its own
 * tabs, so switching chats to another project switches the tabs too. Closing the last tab closes the
 * panel.
 */
export function SidePanel(props: SidePanelProps) {
  const { activeSession, model } = useChat()
  return <PanelContent {...props} activeSession={activeSession} model={model} />
}

/** Apart from the chat's context, which changes with every token of a reply: nothing in the panel shows one. */
const PanelContent = memo(function PanelContent({
  ref,
  className,
  project,
  isDesktop,
  maximized,
  onToggleMaximize,
  closeButtonRef,
  onCollapse,
  activeSession,
  model,
}: SidePanelProps & { activeSession: Session | null; model: string | null }) {
  const { hub, current: terminal } = useTerminals()
  const hostOffline = hub && terminal !== null && !terminal.online
  // A chat in its own worktree has a panel of its own; other chats share the project folder's.
  const projectId = project?.id ?? ''
  const chatId = project ? panelScopeOf(project, activeSession).chatId : null
  const scope = useMemo<api.PanelScope>(() => ({ projectId, chatId }), [projectId, chatId])
  const rootPath = (chatId && activeSession?.workspacePath) || project?.workspacePath || ''
  const key = project ? panelKey(terminal?.id ?? null, project.id, chatId) : ''
  const panel = useSidePanel((state) => state.projects[key]) ?? emptyPanel()
  const openTool = useSidePanel((state) => state.openTool)
  const newTab = useSidePanel((state) => state.newTab)
  const closeTab = useSidePanel((state) => state.closeTab)
  const activate = useSidePanel((state) => state.activate)
  const openTerminal = useOpenTerminal()
  // A terminal tab being closed, waiting for the confirmation that ends its processes.
  const [closing, setClosing] = useState<{
    tabId: string
    shellId: string
    title: string
    cwd: string
    exit: boolean
  } | null>(null)

  // On desktop the chat header's toggle closes the panel; the panel needs its own only when maximized hides it.
  const showClose = !isDesktop || Boolean(maximized)

  const activeTab = panel.tabs.find((tab) => tab.id === panel.activeTabId) ?? panel.tabs[0] ?? null
  const canAsk = useCan(activeSession, 'sideChat')
  const tools = activeSession && canAsk ? CHAT_TOOLS : TOOLS
  const shellOf = (shellId: string | undefined) =>
    shellId
      ? Object.values(useShells.getState().byProject)
          .flat()
          .find((shell) => shell.id === shellId)
      : undefined

  /** Closing a terminal tab ends its shell and everything it started, so that one asks first. */
  function closeTerminalTab(tabId: string, shellId: string) {
    const shell = shellOf(shellId)
    if (!shell) {
      if (closeTab(key, tabId) === 0) onCollapse()
      return
    }
    setClosing({ tabId, shellId, title: shell.title, cwd: shell.cwd, exit: shell.exit !== null })
  }

  /**
   * Opens a tool from the launcher or the + menu: File opens a Files home, Terminal a new shell,
   * Changes switches to the Changes tab when there is one, anything else opens as a new tab.
   */
  function openFromMenu(picked: PanelTool) {
    if (picked === 'terminal') return void openTerminal(scope)
    if (picked === 'files') return newTab(key)
    if (picked === 'changes') {
      const existing = panel.tabs.find((tab) => tab.tool === 'changes')
      if (existing) return activate(key, existing.id)
    }
    openTool(key, picked)
  }

  function closeAnyTab(tabId: string) {
    const tab = panel.tabs.find((item) => item.id === tabId)
    if (tab?.tool === 'terminal' && tab.shellId) return closeTerminalTab(tabId, tab.shellId)
    if (closeTab(key, tabId) === 0) onCollapse()
  }

  return (
    <aside
      ref={ref}
      aria-label="Side panel"
      className={cn('flex h-full w-full min-w-0 flex-col bg-shell md:bg-transparent', className)}
    >
      {hostOffline ? (
        <>
          <PanelBar
            title={isDesktop ? null : 'Tools'}
            isDesktop={isDesktop}
            showClose={showClose}
            closeButtonRef={closeButtonRef}
            onCollapse={onCollapse}
          />
          <div className={CONTENT}>
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
              <FolderOpen className="size-6 text-foreground/40" />
              <p className="text-sm">{terminal?.label} is offline.</p>
            </div>
          </div>
        </>
      ) : project && activeTab ? (
        <>
          <PanelTabs
            tabs={panel.tabs}
            tools={tools}
            activeTabId={activeTab.id}
            onActivate={(tabId) => activate(key, tabId)}
            onClose={closeAnyTab}
            onOpenTool={(picked) => openFromMenu(picked)}
            maximized={maximized}
            onToggleMaximize={onToggleMaximize}
            showClose={isDesktop && showClose}
            leading={isDesktop ? null : <PanelBack ref={closeButtonRef} onClick={onCollapse} />}
            closeButtonRef={closeButtonRef}
            onCollapse={onCollapse}
          />
          <div className={CONTENT}>
            <Suspense fallback={<div className="min-h-0 flex-1" />}>
              {activeTab.tool === 'files' ? (
                <FilesTab
                  key={activeTab.id}
                  panelKey={key}
                  project={project}
                  scope={scope}
                  rootPath={rootPath}
                  panel={panel}
                  tab={activeTab}
                  isDesktop={isDesktop}
                />
              ) : activeTab.tool === 'changes' ? (
                <ChangesTab key={activeTab.id} panelKey={key} project={project} scope={scope} tab={activeTab} />
              ) : activeTab.tool === 'side-chat' && activeSession && canAsk ? (
                <SideChatTab
                  key={`${key}:${activeSession.id}`}
                  session={activeSession}
                  terminalId={terminal?.id ?? null}
                  model={model}
                  isDesktop={isDesktop}
                />
              ) : activeTab.tool === 'terminal' && activeTab.shellId ? (
                <TerminalTab
                  key={activeTab.id}
                  project={project}
                  scope={scope}
                  shellId={activeTab.shellId}
                  visible
                  onDropped={() => {
                    if (closeTab(key, activeTab.id) === 0) onCollapse()
                  }}
                />
              ) : (
                <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
                  <p className="text-sm">
                    {activeTab.tool === 'side-chat'
                      ? activeSession
                        ? 'This chat’s agent has no Side Chat yet.'
                        : 'Open a chat to ask a side question.'
                      : 'This terminal is no longer available.'}
                  </p>
                </div>
              )}
            </Suspense>
          </div>
        </>
      ) : (
        <>
          <PanelBar
            title={isDesktop ? null : 'Tools'}
            isDesktop={isDesktop}
            showClose={showClose}
            closeButtonRef={closeButtonRef}
            onCollapse={onCollapse}
          />
          <div className={CONTENT}>
            {project ? (
              <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
                <div className="grid w-full max-w-[320px] grid-cols-2 gap-3">
                  {tools.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openFromMenu(item.id)}
                      className="flex aspect-[4/3] flex-col items-center justify-center gap-2.5 smooth-surface rounded-(--radius-card) text-sm text-foreground before:transition-colors hover:[--smooth-fill:var(--surface-subtle)] focus-visible:outline-2 [&_svg]:size-[18px] [&_svg]:text-foreground/70"
                    >
                      {item.icon}
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
                <FolderOpen className="size-6 text-foreground/40" />
                <p className="text-sm">Choose a project to browse its files.</p>
              </div>
            )}
          </div>
        </>
      )}
      <CloseTerminalDialog
        shell={closing}
        onOpenChange={(open) => {
          if (!open) setClosing(null)
        }}
        onConfirm={async () => {
          if (!closing) return
          const { tabId, shellId, exit } = closing
          setClosing(null)
          if (!exit) await api.closeShell(shellId).catch(() => {})
          useShells.getState().remove(shellId)
          if (closeTab(key, tabId) === 0) onCollapse()
        }}
      />
    </aside>
  )
})

/**
 * The top row when there are no tabs. On desktop: the close toggle at the right, only when maximized.
 * On a phone the panel is a page pushed over the chat, so it leads with Back and names itself, like
 * the chat's own app bar.
 */
function PanelBar({
  title,
  isDesktop,
  showClose,
  closeButtonRef,
  onCollapse,
}: {
  title: string | null
  isDesktop: boolean
  showClose: boolean
  closeButtonRef?: RefObject<HTMLButtonElement | null>
  onCollapse: () => void
}) {
  if (!isDesktop) {
    return (
      <div className="flex h-12 shrink-0 items-center gap-1 px-1.5">
        <PanelBack ref={closeButtonRef} onClick={onCollapse} />
        {title ? <h2 className="min-w-0 truncate px-1 text-headline text-foreground">{title}</h2> : null}
      </div>
    )
  }
  return (
    <div className="flex h-12 shrink-0 items-center gap-1.5 px-3">
      {showClose ? (
        <IconButton
          ref={closeButtonRef}
          label="Close side panel"
          shortcut="⌘⌥B"
          className="ml-auto"
          onClick={onCollapse}
        >
          <PanelRight />
        </IconButton>
      ) : null}
    </div>
  )
}

/** Phone only: the panel's way back to the chat, in the leading corner where Back always is (44px). */
function PanelBack({ ref, onClick }: { ref?: Ref<HTMLButtonElement>; onClick: () => void }) {
  return (
    <IconButton ref={ref} label="Back to chat" data-touch-icon="" className="shrink-0 touch:size-11" onClick={onClick}>
      <ArrowLeft />
    </IconButton>
  )
}
