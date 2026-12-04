import { SquareTerminal } from 'lucide-react'
import { DEFAULT_TERMINAL_SIZE, useOpenTerminal } from '@/hooks/use-open-terminal'
import { useProjectShells } from '@/hooks/use-project-shells'
import { panelKey, useSidePanel } from '@/state/side-panel-store'
import { useTerminals } from '@/state/terminal-context'
import type { Project } from '@/types'

type TerminalChipProps = {
  project: Project
  /** Unfolds the side panel, so a new terminal is on screen when it starts. */
  onOpenPanel: () => void
}

/**
 * Under the composer, the project's running terminals: a terminal icon and how many, like Cursor's
 * "1 Terminal". Clicking switches to the newest one; with none running it starts one.
 */
export function TerminalChip({ project, onOpenPanel }: TerminalChipProps) {
  const shells = useProjectShells(project.id)
  const openTerminal = useOpenTerminal()
  const { current } = useTerminals()

  if (shells.length === 0) {
    return (
      <button
        type="button"
        aria-label="Open a terminal"
        onClick={() => {
          onOpenPanel()
          void openTerminal(project.id, DEFAULT_TERMINAL_SIZE)
        }}
        className="flex h-6 items-center gap-1.5 rounded-(--radius-control) px-2 text-[13px] font-normal text-foreground/60 transition-colors hover:bg-surface-hover hover:text-foreground [&_svg]:size-3"
        title="Open a terminal in this project"
      >
        <SquareTerminal />
        Terminal
      </button>
    )
  }

  const newest = shells.at(-1)
  return (
    <button
      type="button"
      aria-label={`Show the project's ${shells.length === 1 ? 'terminal' : 'terminals'}`}
      onClick={() => {
        onOpenPanel()
        if (!newest) return
        useSidePanel.getState().openShell(panelKey(current?.id ?? null, project.id), newest.id)
      }}
      className="flex h-6 items-center gap-1.5 rounded-(--radius-control) px-2 text-[13px] font-normal text-foreground/60 transition-colors hover:bg-surface-hover hover:text-foreground [&_svg]:size-3"
      title={shells.map((shell) => shell.cwd).join('\n')}
    >
      <SquareTerminal />
      {shells.length} Terminal{shells.length === 1 ? '' : 's'}
    </button>
  )
}
