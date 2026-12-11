import { useCallback } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { panelKey, useSidePanel } from '@/state/side-panel-store'
import { useShells } from '@/state/shell-store'
import { useTerminals } from '@/state/terminal-context'

/** A shell starts at 80×24; the panel resizes it once the browser has measured itself. */
export const DEFAULT_TERMINAL_SIZE = { cols: 80, rows: 24 }

export type OpenedTerminal = { shellId: string } | { error: string }

/**
 * Opening a terminal from anywhere (the panel's launcher, a chat's "N Terminal" button): starts the
 * shell on the server, makes its tab active, and unfolds the panel; the panel then attaches to it.
 */
export function useOpenTerminal() {
  const terminalId = useTerminals().current?.id ?? null

  return useCallback(
    async (scope: api.PanelScope, size = DEFAULT_TERMINAL_SIZE): Promise<OpenedTerminal> => {
      try {
        const shell = await api.openShell(scope, size)
        useShells.getState().put(shell)
        useSidePanel.getState().openShell(panelKey(terminalId, scope.projectId, scope.chatId), shell.id)
        return { shellId: shell.id }
      } catch (error) {
        return { error: errorMessage(error, 'Could not open a terminal.') }
      }
    },
    [terminalId],
  )
}
