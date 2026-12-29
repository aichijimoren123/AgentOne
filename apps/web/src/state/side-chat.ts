import { create } from 'zustand'
import { currentTerminal } from '@/api/endpoints'
import { plainText } from '@/lib/plain-text'
import type { Message, Session } from '@/types'
import { composerDraftKey } from './composer-draft-store'
import { panelKey, panelScopeOf, useSidePanel } from './side-panel-store'

export type SideQuote = { id: string; role: 'user' | 'assistant'; text: string }
type Draft = { text: string; quote?: SideQuote }
export const EMPTY_SIDE_DRAFT: Draft = { text: '' }

/** Keep only unsent text and a short preview in memory. The actual thread lives on the host. */
export const useSideDrafts = create<{
  drafts: Record<string, Draft>
  edit: (key: string, change: Partial<Draft>) => void
}>((set) => ({
  drafts: {},
  edit: (key, change) =>
    set(({ drafts }) => {
      const draft = { ...EMPTY_SIDE_DRAFT, ...drafts[key], ...change }
      const next = { ...drafts }
      if (draft.text || draft.quote) next[key] = draft
      else delete next[key]
      return { drafts: next }
    }),
}))

export function openSideChat(session: Session, message?: Message) {
  const host = currentTerminal()
  if (message && message.role !== 'tool') {
    if (session.id !== message.sessionId) return
    useSideDrafts.getState().edit(composerDraftKey(host, session.id), {
      quote: {
        id: message.id,
        role: message.role,
        text: plainText(message.content, 240) || message.content.slice(0, 240),
      },
    })
  }
  const scope = panelScopeOf({ id: session.projectId }, session)
  useSidePanel.getState().openTool(panelKey(host, scope.projectId, scope.chatId), 'side-chat')
  window.dispatchEvent(new Event('agent-desk:open-side-panel'))
}
