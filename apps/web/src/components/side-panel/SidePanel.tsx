import { FolderOpen, PanelRight } from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import { cn } from '@/lib/utils'
import { panelKey, emptyPanel, useSidePanel } from '@/state/side-panel-store'
import { useTerminals } from '@/state/terminal-context'
import type { Project } from '@/types'
import { FilesTab } from './FilesTab'
import { PanelTabs } from './PanelTabs'
import { TOOLS } from './tools'

type SidePanelProps = {
  className?: string
  /** The project of the chat on screen; the panel shows its tabs. */
  project: Project | null
  isDesktop: boolean
  maximized?: boolean
  onToggleMaximize?: () => void
  onCollapse: () => void
}

/**
 * Right-hand panel beside the chat. With no tabs it is a launcher for File, Terminal, Changes and
 * Side Chat; each opens as a tab. Every project keeps its own tabs, so switching chats to another
 * project switches the tabs too. Closing the last tab closes the panel.
 */
export function SidePanel({ className, project, isDesktop, maximized, onToggleMaximize, onCollapse }: SidePanelProps) {
  const { current: terminal } = useTerminals()
  const key = project ? panelKey(terminal?.id ?? null, project.id) : ''
  const panel = useSidePanel((state) => state.projects[key]) ?? emptyPanel()
  const openTool = useSidePanel((state) => state.openTool)
  const newTab = useSidePanel((state) => state.newTab)
  const closeTab = useSidePanel((state) => state.closeTab)
  const activate = useSidePanel((state) => state.activate)

  const activeTab = panel.tabs.find((tab) => tab.id === panel.activeTabId) ?? panel.tabs[0] ?? null
  const tool = activeTab ? TOOLS.find((item) => item.id === activeTab.tool) : null

  return (
    <aside aria-label="Side panel" className={cn('flex h-full w-full min-w-0 flex-col bg-background', className)}>
      {project && activeTab ? (
        <>
          <PanelTabs
            tabs={panel.tabs}
            activeTabId={activeTab.id}
            onActivate={(tabId) => activate(key, tabId)}
            onClose={(tabId) => {
              if (closeTab(key, tabId) === 0) onCollapse()
            }}
            onNewTab={() => newTab(key)}
            maximized={maximized}
            onToggleMaximize={onToggleMaximize}
            onCollapse={onCollapse}
          />
          {activeTab.tool === 'files' ? (
            <FilesTab
              key={activeTab.id}
              panelKey={key}
              project={project}
              panel={panel}
              tab={activeTab}
              isDesktop={isDesktop}
            />
          ) : (
            <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
              <span className="[&_svg]:size-6 [&_svg]:text-foreground/50">{tool?.icon}</span>
              <p className="text-[13px]">{tool?.label} is coming soon.</p>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex h-12 shrink-0 items-center gap-1.5 px-3">
            <IconButton label="Close side panel" shortcut="⌘⌥B" className="ml-auto" onClick={onCollapse}>
              <PanelRight />
            </IconButton>
          </div>
          {project ? (
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
              <div className="grid w-full max-w-[320px] grid-cols-2 gap-3">
                {TOOLS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openTool(key, item.id)}
                    className="flex aspect-[4/3] flex-col items-center justify-center gap-2.5 rounded-xl border border-border bg-card text-[13px] text-foreground transition-colors hover:bg-surface-subtle focus-visible:outline-2 [&_svg]:size-[18px] [&_svg]:text-foreground/70"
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
              <p className="text-[13px]">Choose a project to browse its files.</p>
            </div>
          )}
        </>
      )}
    </aside>
  )
}
