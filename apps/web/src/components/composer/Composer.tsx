import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { ArrowUp, BookOpenText, GitPullRequestDraft, Plus, Square } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAutosizeTextarea } from '@/hooks/use-autosize-textarea'
import { finishImage, startImage } from '@/lib/images'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import type { ImageDraft } from '@/types'
import { DraftAttachments } from '@/components/chat/ImageAttachments'
import { ModelPicker } from './ModelPicker'
import { BranchLabel, ProjectContext } from './ProjectPicker'

const MAX_IMAGES = 6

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
 * A soft gray box: attached images, then the message, then a row with "+" (attach images) on the
 * left and the model and a round send or stop button on the right. Under it, a quiet line with the
 * project and branch, or an error. A new chat also gets the project switcher above and starters below.
 */
export function Composer() {
  const { activeSessionId, activeSession, projects, isWorking, models, modelsLoaded, model, setModel, sendMessage, stop } =
    useChat()
  const [draft, setDraft] = useState('')
  const [images, setImages] = useState<ImageDraft[]>([])
  const [sending, setSending] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  useAutosizeTextarea(textareaRef, draft)

  const isNew = activeSessionId === null
  const selected = models.find((item) => item.id === model)
  const canAttach = Boolean(selected?.images)

  // Put the cursor in the box when switching chats (skipped on touch screens, where it pops the keyboard).
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) textareaRef.current?.focus()
  }, [activeSessionId])

  const busy = sending || isWorking
  const noModels = modelsLoaded && models.length === 0
  const ready = images.filter((image) => image.state === 'done')
  const preparing = images.some((image) => image.state === 'processing')
  const hasContent = draft.trim().length > 0 || ready.length > 0
  const canSend = hasContent && !busy && !preparing && model !== null
  const project = isNew ? null : projects.find((item) => item.id === activeSession?.projectId)
  const notice = error ?? (noModels ? 'No models yet. Add an API key in Settings → Models.' : null)

  async function addFiles(files: Iterable<File>) {
    const list = [...files].filter((file) => file.type.startsWith('image/'))
    if (list.length === 0) return
    if (!canAttach) {
      setError(`${selected?.name ?? 'This model'} cannot read images. Pick another model to attach them.`)
      return
    }
    setError(null)
    const room = MAX_IMAGES - images.length
    if (list.length > room) setError(`Attach at most ${MAX_IMAGES} images.`)
    // Each image shows up right away as "Preparing…", then turns into its final card.
    const drafts = list.slice(0, room).map((file) => ({ file, draft: startImage(file) }))
    setImages((current) => [...current, ...drafts.map((item) => item.draft)])
    await Promise.all(
      drafts.map(async ({ file, draft }) => {
        const done = await finishImage(draft, file)
        setImages((current) => current.map((item) => (item.id === draft.id ? done : item)))
      }),
    )
  }

  function removeImage(id: string) {
    setImages((current) => {
      const gone = current.find((item) => item.id === id)
      if (gone) URL.revokeObjectURL(gone.preview)
      return current.filter((item) => item.id !== id)
    })
  }

  async function submit() {
    const content = draft.trim()
    if (!hasContent || busy || preparing) return
    const sentImages = ready
    setSending(true)
    setError(null)
    setDraft('')
    setImages([])
    try {
      await sendMessage(content, sentImages)
      for (const image of images) URL.revokeObjectURL(image.preview)
    } catch (reason) {
      setDraft((current) => current || content)
      setImages((current) => (current.length ? current : sentImages))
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

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'))
    if (files.length === 0) return
    event.preventDefault()
    void addFiles(files)
  }

  // Clicking the padding or the row's gaps should still focus the text.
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
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault()
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return
          event.preventDefault()
          void addFiles(event.dataTransfer.files)
        }}
        className="rounded-[22px] bg-muted px-3 pt-3 pb-2.5"
      >
        <DraftAttachments images={images} onRemove={removeImage} />

        <textarea
          ref={textareaRef}
          rows={isNew ? 2 : 1}
          value={draft}
          placeholder={isNew ? 'Ask, plan, or build something' : 'Send follow-up'}
          aria-label="Message"
          className="block w-full resize-none bg-transparent px-1.5 text-[14px] leading-[22px] outline-none placeholder:text-muted-foreground/80"
          onChange={(event) => {
            setDraft(event.target.value)
            if (error) setError(null)
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />

        <div data-focus-text className="mt-2.5 flex items-center gap-1.5">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            hidden
            onChange={(event) => {
              if (event.target.files) void addFiles(event.target.files)
              event.target.value = ''
            }}
          />
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Attach images"
                  disabled={!canAttach || images.length >= MAX_IMAGES}
                  onClick={() => fileRef.current?.click()}
                  className="rounded-full border-black/[0.08] bg-card text-foreground/70 hover:bg-card hover:text-foreground disabled:opacity-40"
                />
              }
            >
              <Plus className="size-4" />
            </TooltipTrigger>
            <TooltipContent side="top">
              {canAttach ? 'Attach images' : `${selected?.name ?? 'This model'} cannot read images`}
            </TooltipContent>
          </Tooltip>

          <div data-focus-text className="min-w-0 flex-1" />

          <ModelPicker models={models} value={model} onChange={setModel} />

          {isWorking && activeSessionId ? (
            <Button
              type="button"
              size="icon"
              disabled={stopping}
              onClick={() => void onStop()}
              aria-label="Stop the agent"
              className="rounded-full disabled:opacity-40"
            >
              <Square className="size-3 fill-current" strokeWidth={0} />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              disabled={!canSend}
              aria-label="Send message"
              className="rounded-full disabled:opacity-25"
            >
              <ArrowUp className="size-4" strokeWidth={2.4} />
            </Button>
          )}
        </div>
      </form>

      {isNew ? (
        <>
          {notice ? <Notice text={notice} /> : null}
          <div className="flex flex-wrap gap-2 px-0.5 pt-3">
            {SUGGESTIONS.map(({ label, icon: Icon, prompt }, index) => (
              <Button
                key={label}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => applySuggestion(prompt)}
                className={cn(
                  'h-8 gap-1.5 rounded-full px-3 font-normal',
                  index === 0
                    ? 'border-emerald-600/15 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/70 hover:text-emerald-800'
                    : 'border-black/[0.09] text-foreground/80',
                )}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                {label}
              </Button>
            ))}
          </div>
        </>
      ) : (
        <div className="flex h-8 items-center gap-3 px-3 text-[12px] text-muted-foreground">
          {project ? (
            <span className="flex min-w-0 items-center" title={project.workspacePath}>
              <span className="truncate">{project.name}</span>
              {project.branch ? <BranchLabel branch={project.branch} /> : null}
            </span>
          ) : null}
          {notice ? (
            <p role="alert" className="ml-auto min-w-0 truncate text-destructive">
              {notice}
            </p>
          ) : null}
        </div>
      )}
    </div>
  )
}

function Notice({ text }: { text: string }) {
  return (
    <p role="alert" className="px-3 pt-2 text-[12px] text-destructive">
      {text}
    </p>
  )
}
