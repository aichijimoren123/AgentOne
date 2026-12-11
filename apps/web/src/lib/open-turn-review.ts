import { panelKey, useSidePanel } from '@/state/side-panel-store'

/** Review or a filename on the files-changed card: open Changes on that turn, then it loads the diff. */
export function openTurnReview(input: {
  terminalId: string | null
  projectId: string
  sessionId: string
  /** Set when the chat has its own worktree: its turns open in its own panel. */
  chatId?: string | null
  turnId: string
  path?: string
}) {
  useSidePanel.getState().openChanges(panelKey(input.terminalId, input.projectId, input.chatId), {
    mode: 'turn',
    sessionId: input.sessionId,
    turnId: input.turnId,
    focus: input.path ? { path: input.path, nonce: Date.now() } : undefined,
  })
  window.dispatchEvent(new Event('agent-desk:open-side-panel'))
}
