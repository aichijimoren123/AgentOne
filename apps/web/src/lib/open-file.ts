import { panelKey, useSidePanel } from '@/state/side-panel-store'
import type { PanelScope } from '@/api/endpoints'

/** Shows a file in the Files tab, opening the side panel. `scope.chatId` is set for a chat with its own worktree. */
export function openFileInPanel(terminalId: string | null, scope: PanelScope, path: string, line?: number) {
  useSidePanel.getState().openFile(panelKey(terminalId, scope.projectId, scope.chatId), path, { line })
  window.dispatchEvent(new Event('agent-desk:open-side-panel'))
}
