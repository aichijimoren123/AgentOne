import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { ArrowUp, FolderGit2, LoaderCircle, Square } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { useAutosizeTextarea } from '@/hooks/use-autosize-textarea'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { ModelPicker } from './ModelPicker'

export function Composer() {
  const {
    activeSessionId,
    activeSession,
    pendingToolCall,
    isWorking,
    models,
    modelsLoaded,
    model,
    setModel,
    sendMessage,
    stop,
  } = useChat()
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  useAutosizeTextarea(textareaRef, draft)

  // Put the cursor in the box when switching chats (skipped on touch screens, where it pops the keyboard).
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) textareaRef.current?.focus()
  }, [activeSessionId])

  const [stopping, setStopping] = useState(false)
  const busy = sending || isWorking
  const noModels = modelsLoaded && models.length === 0
  const canSend = draft.trim().length > 0 && !busy && model !== null
  const status =
    error ??
    (noModels
      ? 'No models available. Run `pi` on the server machine and /login, or set an API key.'
      : pendingToolCall
        ? 'Approve or deny the tool call to continue.'
        : isWorking
          ? 'Working…'
          : null)

  async function onStop() {
    setStopping(true)
    try {
      await stop()
    } finally {
      setStopping(false)
    }
  }

  async function submit() {
    const content = draft.trim()
    if (!content || busy) return
    setSending(true)
    setError(null)
    setDraft('')
    try {
      await sendMessage(content)
    } catch (reason) {
      setDraft((current) => current || content)
      setError(errorMessage(reason, 'Could not send your message.'))
    } finally {
      setSending(false)
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
    }
  }

  // Clicking the padding around the textarea should still focus it.
  function onFormClick(event: MouseEvent<HTMLFormElement>) {
    if (event.target === event.currentTarget) textareaRef.current?.focus()
  }

  const placeholder = activeSessionId ? 'Send follow-up' : 'Ask anything'
  const project = activeSession?.projectName

  return (
    <div className="sm:-mx-3">
      <form
        onClick={onFormClick}
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void submit()
        }}
        className="flex items-end gap-1 rounded-[16px] border bg-card py-1.5 pr-1.5 pl-4 shadow-[0_1px_3px_rgb(0_0_0/0.04)] transition-[border-color,box-shadow] focus-within:border-[#d4d4d4] focus-within:shadow-[0_2px_10px_rgb(0_0_0/0.06)]"
      >
        <textarea
          ref={textareaRef}
          rows={1}
          value={draft}
          placeholder={placeholder}
          aria-label="Message"
          className="block min-w-0 flex-1 resize-none bg-transparent py-1 text-[15px] leading-6 outline-none placeholder:text-muted-foreground"
          onChange={(event) => {
            setDraft(event.target.value)
            if (error) setError(null)
          }}
          onKeyDown={onKeyDown}
        />
        <ModelPicker models={models} value={model} onChange={setModel} />
        {isWorking && activeSessionId ? (
          <button
            type="button"
            disabled={stopping}
            onClick={() => void onStop()}
            aria-label="Stop the agent"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-85 disabled:cursor-default disabled:opacity-40"
          >
            <Square className="size-3 fill-current" strokeWidth={0} />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!canSend}
            aria-label="Send message"
            className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-85 disabled:cursor-default disabled:opacity-20"
          >
            <ArrowUp className="size-4" strokeWidth={2.4} />
          </button>
        )}
      </form>
      <div className="flex h-8 items-center gap-3 px-2.5 text-xs text-muted-foreground">
        {project ? (
          <span className="flex min-w-0 items-center gap-1.5" title={activeSession?.workspacePath}>
            <FolderGit2 className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{project}</span>
          </span>
        ) : null}
        <p
          role={error ? 'alert' : 'status'}
          className={cn('ml-auto flex min-w-0 items-center gap-1.5', error ? 'text-destructive' : undefined)}
        >
          <span className="truncate">{status}</span>
          {isWorking && !pendingToolCall && !error ? <LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden="true" /> : null}
        </p>
      </div>
    </div>
  )
}
