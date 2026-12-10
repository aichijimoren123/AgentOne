import { X } from 'lucide-react'
import { useChat } from '@/state/chat-context'

export function Toast() {
  const { notice, dismissNotice } = useChat()
  if (!notice) return null

  return (
    <div
      role="status"
      className="fixed top-4 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-3 rounded-full bg-foreground py-2 pr-2.5 pl-4 text-[13px] text-background shadow-(--shadow-modal) animate-in fade-in slide-in-from-top-2"
    >
      <span className="min-w-0 truncate">{notice}</span>
      <button type="button" aria-label="Dismiss" className="opacity-60 hover:opacity-100" onClick={dismissNotice}>
        <X className="size-4" />
      </button>
    </div>
  )
}
