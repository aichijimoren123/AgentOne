import type { ReactNode } from 'react'
import { ArrowLeft, FileText, GitCompareArrows, MessageCircle, PanelRight, SquareTerminal } from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import { cn } from '@/lib/utils'

export type SidePanelTool = 'file' | 'terminal' | 'changes' | 'side-chat'

const TOOLS: { id: SidePanelTool; label: string; icon: ReactNode }[] = [
  { id: 'file', label: 'File', icon: <FileText /> },
  { id: 'terminal', label: 'Terminal', icon: <SquareTerminal /> },
  { id: 'changes', label: 'Changes', icon: <GitCompareArrows /> },
  { id: 'side-chat', label: 'Side Chat', icon: <MessageCircle /> },
]

type SidePanelProps = {
  className?: string
  tool: SidePanelTool | null
  onToolChange: (tool: SidePanelTool | null) => void
  onCollapse: () => void
}

/** Right-hand panel beside the chat: a launcher for File, Terminal, Changes and Side Chat. */
export function SidePanel({ className, tool, onToolChange, onCollapse }: SidePanelProps) {
  const active = TOOLS.find((item) => item.id === tool) ?? null

  return (
    <aside
      aria-label="Side panel"
      className={cn('flex w-[min(480px,42vw)] shrink-0 flex-col border-l border-border bg-background', className)}
    >
      <div className="flex h-12 shrink-0 items-center gap-1.5 px-3">
        {active ? (
          <>
            <IconButton label="Back" onClick={() => onToolChange(null)}>
              <ArrowLeft />
            </IconButton>
            <span className="min-w-0 truncate text-[13px] font-medium text-foreground">{active.label}</span>
          </>
        ) : null}
        <IconButton label="Close side panel" shortcut="⌘⌥B" className="ml-auto" onClick={onCollapse}>
          <PanelRight />
        </IconButton>
      </div>

      {active ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-muted-foreground">
          <span className="[&_svg]:size-6 [&_svg]:text-foreground/50">{active.icon}</span>
          <p className="text-[13px]">{active.label} is coming soon.</p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-6">
          <div className="grid w-full max-w-[320px] grid-cols-2 gap-3">
            {TOOLS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onToolChange(item.id)}
                className="flex aspect-[4/3] flex-col items-center justify-center gap-2.5 rounded-xl border border-border bg-card text-[13px] text-foreground transition-colors hover:bg-surface-subtle focus-visible:outline-2 [&_svg]:size-[18px] [&_svg]:text-foreground/70"
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </aside>
  )
}
