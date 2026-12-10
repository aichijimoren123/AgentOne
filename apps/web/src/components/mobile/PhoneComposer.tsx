import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowUp, Mic, Plus } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { DraftAttachments } from '@/components/chat/ImageAttachments'
import { ApprovalModePicker } from '@/components/composer/ApprovalModePicker'
import { enterSends, TOUCH_KEYBOARD_QUERY } from '@/components/composer/composer-keys'
import { ProjectContext } from '@/components/composer/ProjectPicker'
import { useAutosizeTextarea } from '@/hooks/use-autosize-textarea'
import { useMediaQuery } from '@/hooks/use-media-query'
import { finishImage, startImage } from '@/lib/images'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import type { ApprovalMode, ImageDraft } from '@/types'
import { WaveformIcon } from './phone-controls'

const MAX_IMAGES = 6

type PhoneComposerProps = {
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
}

/**
 * The session-list composer. One surface: a bottom pill that grows in place into a single card.
 * Project, branch, and approval are the existing controls, inside the card. There is no outer tray.
 * The desktop composer is a different component and is not used here.
 */
export function PhoneComposer({ expanded, onExpandedChange }: PhoneComposerProps) {
  const { model, models, approvalMode, setApprovalMode, sendMessage, startNewChat } = useChat()
  const [draft, setDraft] = useState('')
  const [images, setImages] = useState<ImageDraft[]>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const imagesRef = useRef(images)
  const keyboardInset = useKeyboardInset(expanded)
  const touchKeyboard = useMediaQuery(TOUCH_KEYBOARD_QUERY)
  useAutosizeTextarea(textareaRef, draft)

  const selected = models.find((item) => item.id === model)
  const canAttach = Boolean(selected?.images)
  const ready = images.filter((image) => image.state === 'done')
  const preparing = images.some((image) => image.state === 'processing')
  const hasContent = draft.trim().length > 0 || ready.length > 0
  const canSend = hasContent && !sending && !preparing && model !== null

  useEffect(() => {
    imagesRef.current = images
  }, [images])

  useEffect(() => {
    return () => {
      for (const image of imagesRef.current) URL.revokeObjectURL(image.preview)
    }
  }, [])

  useEffect(() => {
    if (!expanded) return
    const id = requestAnimationFrame(() => textareaRef.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [expanded])

  useEffect(() => {
    if (!expanded) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      onExpandedChange(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [expanded, onExpandedChange])

  function expand() {
    startNewChat()
    onExpandedChange(true)
  }

  function focusMessage() {
    textareaRef.current?.focus()
  }

  async function addFiles(files: File[]) {
    const list = [...files].filter((file) => file.type.startsWith('image/'))
    if (list.length === 0) return
    if (!canAttach) {
      setError(`${selected?.name ?? 'This model'} cannot read images. Pick another model to attach them.`)
      return
    }
    setError(null)
    const room = MAX_IMAGES - images.length
    if (list.length > room) setError(`Attach at most ${MAX_IMAGES} images.`)
    const drafts = list.slice(0, room).map((file) => ({ file, draft: startImage(file) }))
    setImages((current) => [...current, ...drafts.map((item) => item.draft)])
    await Promise.all(
      drafts.map(async ({ file, draft: image }) => {
        const done = await finishImage(image, file)
        setImages((current) => current.map((item) => (item.id === image.id ? done : item)))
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
    if (!canSend) return
    const sentImages = ready
    setSending(true)
    setError(null)
    setDraft('')
    setImages([])
    try {
      await sendMessage(content, sentImages)
      for (const image of sentImages) URL.revokeObjectURL(image.preview)
    } catch (reason) {
      setDraft((current) => current || content)
      setImages((current) => (current.length ? current : sentImages))
      setError(errorMessage(reason, 'Could not send your message.'))
    } finally {
      setSending(false)
    }
  }

  async function changeApprovalMode(next: ApprovalMode) {
    setError(null)
    try {
      await setApprovalMode(next)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not change permissions.'))
    }
  }

  return (
    <>
      {expanded ? (
        <button
          type="button"
          aria-label="Close composer"
          data-phone-composer-backdrop=""
          className="fixed inset-0 z-20 bg-black/40"
          onClick={() => onExpandedChange(false)}
        />
      ) : null}
      <div
        className="pointer-events-none fixed inset-x-0 z-30 px-3"
        style={{
          bottom: expanded ? keyboardInset : 0,
          paddingBottom: expanded && keyboardInset > 0 ? 8 : undefined,
        }}
      >
        <div
          className={cn(
            'pointer-events-auto',
            (!expanded || keyboardInset === 0) && 'pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]',
          )}
        >
          <div
            data-phone-composer=""
            data-expanded={expanded ? 'true' : 'false'}
            data-phone-composer-card={expanded ? '' : undefined}
            className={cn(
              // Only the shadow fades. The card's height jumps when it expands, and a rounded-full (about 3.4e7px)
              // radius interpolated to 20px stays in the hundreds of thousands of px for most of the curve, which
              // drew the card as an ellipse that clipped its own text.
              'border border-border bg-card motion-safe:transition-[box-shadow] motion-safe:duration-500 motion-safe:ease-[cubic-bezier(0.32,0.72,0,1)]',
              expanded ? 'rounded-[20px] shadow-(--shadow-composer)' : 'rounded-full',
            )}
          >
            {expanded ? (
              <form
                onSubmit={(event: FormEvent) => {
                  event.preventDefault()
                  void submit()
                }}
              >
                <div className="flex min-h-11 min-w-0 items-center px-2 pt-1.5 [&>button]:max-w-[58%] [&>button]:shrink-0 [&>span]:min-w-0 [&>span]:flex-1">
                  <ProjectContext />
                </div>
                {error ? (
                  <p role="alert" className="px-4 text-footnote text-destructive">
                    {error}
                  </p>
                ) : null}
                <div className="px-4 pt-1">
                  <DraftAttachments images={images} onRemove={removeImage} />
                  <textarea
                    ref={textareaRef}
                    rows={3}
                    value={draft}
                    name="message"
                    aria-label="Message"
                    placeholder="Plan, ask, build..."
                    enterKeyHint={touchKeyboard ? 'enter' : 'send'}
                    className="block max-h-[240px] min-h-[72px] w-full resize-none bg-transparent text-callout text-foreground outline-none placeholder:text-muted-foreground"
                    onChange={(event) => {
                      setDraft(event.target.value)
                      if (error) setError(null)
                    }}
                    onKeyDown={(event) => {
                      if (
                        enterSends(
                          {
                            key: event.key,
                            shiftKey: event.shiftKey,
                            isComposing: event.nativeEvent.isComposing,
                          },
                          touchKeyboard,
                        )
                      ) {
                        event.preventDefault()
                        void submit()
                      }
                    }}
                    onPaste={(event) => {
                      const files = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'))
                      if (files.length === 0) return
                      event.preventDefault()
                      void addFiles(files)
                    }}
                  />
                </div>
                <div data-slot="composer-toolbar" className="flex items-center gap-0.5 px-1.5 pb-1.5">
                  <input
                    ref={fileRef}
                    type="file"
                    name="images"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    multiple
                    hidden
                    onChange={(event) => {
                      if (event.target.files) void addFiles([...event.target.files])
                      event.target.value = ''
                    }}
                  />
                  <IconHit label="Attach images" onClick={() => fileRef.current?.click()}>
                    <Plus className="size-6" aria-hidden="true" />
                  </IconHit>
                  <ApprovalModePicker value={approvalMode} onChange={changeApprovalMode} returnFocus={textareaRef} />
                  <div className="min-w-0 flex-1" />
                  <IconHit label="Microphone" onClick={focusMessage}>
                    <Mic className="size-5" aria-hidden="true" />
                  </IconHit>
                  {canSend ? (
                    <button
                      type="submit"
                      aria-label="Send message"
                      className="flex size-11 items-center justify-center"
                    >
                      <span className="flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground">
                        <ArrowUp className="size-5" aria-hidden="true" />
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-label="Voice"
                      onClick={focusMessage}
                      className="flex size-11 items-center justify-center"
                    >
                      <span className="flex size-9 items-center justify-center rounded-full bg-primary text-primary-foreground">
                        <WaveformIcon />
                      </span>
                    </button>
                  )}
                </div>
              </form>
            ) : (
              <button
                type="button"
                data-new-chat-bar=""
                aria-expanded={false}
                onClick={expand}
                className="flex min-h-[52px] w-full items-center gap-2 rounded-full px-1.5 text-left"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-control-fill text-muted-foreground">
                  <Plus className="size-5" aria-hidden="true" />
                </span>
                <span className="min-w-0 flex-1 truncate text-callout text-muted-foreground">Plan, ask, build...</span>
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-control-fill text-muted-foreground">
                  <Mic className="size-5" aria-hidden="true" />
                </span>
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                  <WaveformIcon />
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  )
}

function IconHit({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="flex size-11 items-center justify-center text-foreground"
    >
      {children}
    </button>
  )
}

/** How far the on-screen keyboard covers the layout viewport, so the card sits above it. */
function useKeyboardInset(active: boolean) {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    if (!active) return
    const viewport = window.visualViewport
    if (!viewport) return
    const update = () => {
      const overlap = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      setInset(overlap > 80 ? Math.round(overlap) : 0)
    }
    const frame = requestAnimationFrame(update)
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [active])
  return inset
}
