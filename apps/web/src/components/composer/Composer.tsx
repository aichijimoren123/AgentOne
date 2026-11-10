import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react'
import { ArrowUp, BookOpenText, GitPullRequestDraft, LoaderCircle, Square } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { useAutosizeTextarea } from '@/hooks/use-autosize-textarea'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { ModelPicker } from './ModelPicker'
import { BranchLabel, ProjectContext } from './ProjectPicker'

/** Starters under a new chat's composer. They fill the box; nothing is sent until the user does. */
const SUGGESTIONS = [
  {
    label: 'Explain this project',
    icon: BookOpenText,
    prompt: 'Give me a tour of this project: what it does, how the code is laid out, and how to run and test it.',
  },
  {
    label: 'Review my changes',
    icon: GitPullRequestDraft,
    prompt: 'Review the uncommitted changes in this repository. Point out bugs, risky spots, and anything missing tests.',
  },
]

/**
 * One box: the message on top, a toolbar under it (status on the left; model and send or stop on
 * the right). A new chat also gets the project line above the box and starters below it.
 */
export function Composer() {
  const {
    activeSessionId,
    activeSession,
    projects,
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
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  useAutosizeTextarea(textareaRef, draft)

  const isNew = activeSessionId === null

  // Put the cursor in the box when switching chats (skipped on touch screens, where it pops the keyboard).
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) textareaRef.current?.focus()
  }, [activeSessionId])

  const busy = sending || isWorking
  const noModels = modelsLoaded && models.length === 0
  const canSend = draft.trim().length > 0 && !busy && model !== null
  const project = activeSession ? projects.find((item) => item.id === activeSession.projectId) : null

  const status: { text: string; tone: 'error' | 'busy' | 'quiet' } | null = error
    ? { text: error, tone: 'error' }
    : noModels
      ? { text: 'No models. Run pi on the server machine and /login, or set an API key.', tone: 'error' }
      : pendingToolCall
        ? { text: 'Approve or deny the tool call to continue', tone: 'quiet' }
        : isWorking
          ? { text: 'Working…', tone: 'busy' }
          : null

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

  async function onStop() {
    setStopping(true)
    try {
      await stop()
    } finally {
      setStopping(false)
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
    }
  }

  // Clicking the padding or toolbar gaps should still focus the text.
  function onBoxClick(event: MouseEvent<HTMLFormElement>) {
    const target = event.target as HTMLElement
    if (target === event.currentTarget || target.dataset.focusText !== undefined) textareaRef.current?.focus()
  }

  function applySuggestion(prompt: string) {
    setDraft(prompt)
    setError(null)
    requestAnimationFrame(() => {
      const node = textareaRef.current
      if (!node) return
      node.focus()
      node.setSelectionRange(prompt.length, prompt.length)
    })
  }

  return (
    <div className="sm:-mx-3">
      {isNew ? <ProjectContext /> : null}

      <form
        onClick={onBoxClick}
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void submit()
        }}
        className="rounded-[16px] border border-black/[0.1] bg-card px-3.5 pt-3 pb-2 transition-colors focus-within:border-black/[0.18]"
      >
        <textarea
          ref={textareaRef}
          rows={isNew ? 2 : 1}
          value={draft}
          placeholder={isNew ? 'Ask, plan, or build something' : 'Send follow-up'}
          aria-label="Message"
          className="block w-full resize-none bg-transparent px-0.5 text-[14px] leading-[22px] outline-none placeholder:text-muted-foreground/80"
          onChange={(event) => {
            setDraft(event.target.value)
            if (error) setError(null)
          }}
          onKeyDown={onKeyDown}
        />

        <div data-focus-text className="mt-1.5 flex h-8 items-center gap-1">
          <div data-focus-text className="flex min-w-0 flex-1 items-center gap-1.5 text-[13px]">
            {status ? (
              <p
                role={status.tone === 'error' ? 'alert' : 'status'}
                className={cn(
                  'flex min-w-0 items-center gap-1.5 px-0.5',
                  status.tone === 'error' ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {status.tone === 'busy' ? (
                  <LoaderCircle className="size-3.5 shrink-0 animate-spin" aria-hidden="true" />
                ) : null}
                <span className="truncate">{status.text}</span>
              </p>
            ) : !isNew && project ? (
              <span
                className="flex min-w-0 items-center text-muted-foreground"
                title={project.workspacePath}
                data-focus-text
              >
                <span className="truncate px-0.5">{project.name}</span>
                {project.branch ? <BranchLabel branch={project.branch} /> : null}
              </span>
            ) : null}
          </div>

          <ModelPicker models={models} value={model} onChange={setModel} />

          {isWorking && activeSessionId ? (
            <button
              type="button"
              disabled={stopping}
              onClick={() => void onStop()}
              aria-label="Stop the agent"
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-85 disabled:opacity-40"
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
        </div>
      </form>

      {isNew ? (
        <div className="flex flex-wrap gap-2 px-0.5 pt-3">
          {SUGGESTIONS.map(({ label, icon: Icon, prompt }, index) => (
            <button
              key={label}
              type="button"
              onClick={() => applySuggestion(prompt)}
              className={cn(
                'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[13px] transition-colors',
                index === 0
                  ? 'border-emerald-600/15 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/70'
                  : 'border-black/[0.09] bg-card text-foreground/80 hover:bg-black/[0.03]',
              )}
            >
              <Icon className="size-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      ) : (
        <div className="h-3" />
      )}
    </div>
  )
}
