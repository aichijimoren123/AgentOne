import { useEffect, useState } from 'react'
import { Plus, SquareTerminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DEFAULT_TERMINAL_SIZE, useOpenTerminal } from '@/hooks/use-open-terminal'
import { useProjectShells } from '@/hooks/use-project-shells'
import { useShells } from '@/state/shell-store'
import type { PanelScope } from '@/api/endpoints'
import type { Project } from '@/types'
import { TerminalView } from './TerminalView'

type TerminalTabProps = {
  project: Project
  /** The project folder, or the worktree of the chat the panel follows. */
  scope: PanelScope
  shellId: string
  /** This tab is the active one and the panel is open: the only time xterm can be measured. */
  visible: boolean
  /** The tab's shell is gone (closed elsewhere or on another device). */
  onDropped: () => void
}

/**
 * A Terminal tab: just the terminal. Switching, opening and closing terminals happen in the panel's
 * own tab bar. A shell that exited by itself stays readable here until its tab is closed.
 */
export function TerminalTab({ project, scope, shellId, visible, onDropped }: TerminalTabProps) {
  const shells = useProjectShells(scope)
  const openTerminal = useOpenTerminal()
  const [error, setError] = useState<string | null>(null)
  const shell = shells.find((item) => item.id === shellId) ?? null

  // Listed before, then gone: closed in another tab or on another device.
  useEffect(() => {
    if (!shell && shells.length > 0) onDropped()
  }, [shell, shells.length, onDropped])

  if (shell) {
    return (
      <TerminalView
        key={shell.id}
        shell={shell}
        visible={visible}
        onShell={(next) => useShells.getState().put(next)}
        onEnded={() => void useShells.getState().load(project.id)}
      />
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2.5 px-6 text-center text-muted-foreground">
      <SquareTerminal className="size-6 text-foreground/40" />
      <p className="text-[13px]">This terminal has closed.</p>
      <Button
        variant="outline"
        size="sm"
        onClick={async () => {
          setError(null)
          const opened = await openTerminal(scope, DEFAULT_TERMINAL_SIZE)
          if ('error' in opened) setError(opened.error)
        }}
      >
        <Plus />
        New terminal
      </Button>
      {error ? <p className="text-[12px] text-destructive">{error}</p> : null}
    </div>
  )
}
