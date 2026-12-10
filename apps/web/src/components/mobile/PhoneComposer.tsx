import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ArrowUp, Mic, Plus } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { DraftAttachments } from '@/components/chat/ImageAttachments'
import { ApprovalModePicker } from '@/components/composer/ApprovalModePicker'
import { enterSends, TOUCH_KEYBOARD_QUERY } from '@/components/composer/composer-keys'
import { ProjectContext } from '@/components/composer/ProjectPicker'
import { useMediaQuery } from '@/hooks/use-media-query'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { finishImage, startImage } from '@/lib/images'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import type { ApprovalMode, ImageDraft } from '@/types'
import { WaveformIcon } from './phone-controls'
import { playPhoneComposerFade, type ComposerFlight } from './phone-composer-motion'

const MAX_IMAGES = 6

type PhoneComposerProps = {
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
}

type FlightDirection = 'open' | 'close'

/**
 * The phone composer. One bar at the bottom of the project list and the session list.
 * Collapsed, it is a capsule. Open, the same bar is a single-line field of the same height
 * and width: plus, the field, permissions, microphone, and voice stay on that one row.
 * The project and its branch sit above the border, outside the bar.
 * The desktop composer is a different component and is not used here.
 */
export function PhoneComposer({ expanded, onExpandedChange }: PhoneComposerProps) {
  const { model, models, approvalMode, setApprovalMode, sendMessage, startNewChat } = useChat()
  const [draft, setDraft] = useState('')
  const [images, setImages] = useState<ImageDraft[]>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [motion, setMotion] = useState<FlightDirection | 'idle'>('idle')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const imagesRef = useRef(images)
  const contextRef = useRef<HTMLDivElement>(null)
  const labelRef = useRef<HTMLButtonElement>(null)
  const fieldRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLButtonElement>(null)
  const flightRef = useRef<ComposerFlight | null>(null)
  const generationRef = useRef(0)
  const moving = motion !== 'idle'
  const showLabel = !expanded || moving
  const showField = expanded || motion === 'close'
  const showContext = expanded || moving
  const keyboardActive = expanded && motion === 'idle'
  const keyboardInset = useKeyboardInset(keyboardActive)
  const lift = keyboardActive ? keyboardInset : 0
  const touchKeyboard = useMediaQuery(TOUCH_KEYBOARD_QUERY)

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

  useLayoutEffect(() => {
    if (motion === 'idle') {
      flightRef.current?.cancel()
      flightRef.current = null
      return
    }
    const generation = ++generationRef.current
    const flight = playPhoneComposerFade(
      {
        context: contextRef.current,
        label: labelRef.current,
        field: fieldRef.current,
        backdrop: backdropRef.current,
      },
      { from: motion === 'open' ? 0 : 1, to: motion === 'open' ? 1 : 0, reduced: prefersReducedMotion() },
    )
    flightRef.current = flight
    if (!flight.running) {
      setMotion('idle')
      return
    }
    void flight.finished.then(() => {
      if (generationRef.current !== generation) return
      setMotion('idle')
    })
    return () => {
      generationRef.current += 1
      flight.cancel()
    }
  }, [motion])

  useEffect(() => {
    if (!keyboardActive) return
    const node = textareaRef.current
    if (!node || document.activeElement === node) return
    const id = requestAnimationFrame(() => {
      if (document.activeElement !== node) node.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(id)
  }, [keyboardActive])

  const begin = useCallback(
    (direction: FlightDirection) => {
      setMotion(direction)
      onExpandedChange(direction === 'open')
    },
    [onExpandedChange],
  )

  const expand = useCallback(() => {
    if (expanded && motion !== 'close') return
    if (motion === 'idle') startNewChat()
    begin('open')
  }, [begin, expanded, motion, startNewChat])

  const collapse = useCallback(() => {
    if (!expanded && motion !== 'open') return
    begin('close')
  }, [begin, expanded, motion])

  useEffect(() => {
    if (!expanded && motion !== 'open') return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      collapse()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [collapse, expanded, motion])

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

  const labelAlone = showLabel && !showField

  return (
    <>
      {showContext ? (
        <button
          ref={backdropRef}
          type="button"
          aria-label="Close composer"
          data-phone-composer-backdrop=""
          className="fixed inset-0 z-20 bg-black/40"
          onClick={collapse}
        />
      ) : null}
      <div
        className="pointer-events-none fixed inset-x-0 z-30 px-3"
        style={{
          bottom: lift,
          paddingBottom: lift > 0 ? 8 : undefined,
        }}
      >
        <div className={cn('pointer-events-auto', lift === 0 && 'pb-[max(0.75rem,env(safe-area-inset-bottom,0px))]')}>
          {showContext ? (
            <div ref={contextRef} className="mb-[8px] flex min-w-0 items-center gap-1 overflow-visible px-1">
              <ProjectContext />
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="mb-[4px] px-3 text-[12px] leading-5 text-destructive">
              {error}
            </p>
          ) : null}
          {images.length > 0 ? (
            <div className="mb-[8px] px-1">
              <DraftAttachments images={images} onRemove={removeImage} />
            </div>
          ) : null}
          <form
            data-phone-composer=""
            data-expanded={expanded ? 'true' : 'false'}
            data-phone-composer-card={expanded ? '' : undefined}
            className="flex min-h-[52px] items-center gap-2 rounded-full border border-[#e3e3e3] bg-white px-1.5"
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              void submit()
            }}
          >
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
            <RoundIcon
              label={expanded ? 'Attach images' : 'Add'}
              tone="muted"
              onClick={expanded ? () => fileRef.current?.click() : expand}
            >
              <Plus className="size-5" aria-hidden="true" />
            </RoundIcon>
            <div className="relative flex min-h-[24px] min-w-0 flex-1 items-center">
              {showLabel ? (
                <button
                  ref={labelRef}
                  type="button"
                  data-new-chat-bar={expanded ? undefined : ''}
                  aria-expanded={expanded ? undefined : false}
                  aria-hidden={expanded ? true : undefined}
                  tabIndex={expanded ? -1 : undefined}
                  onClick={expand}
                  className={cn(
                    'truncate text-left text-[16px] text-[#b0b0b0]',
                    labelAlone ? 'min-w-0 flex-1' : 'absolute inset-0',
                  )}
                >
                  Plan, ask, build...
                </button>
              ) : null}
              {showField ? (
                <div ref={fieldRef} className="flex min-w-0 flex-1 items-center gap-1">
                  <textarea
                    ref={textareaRef}
                    rows={1}
                    value={draft}
                    name="message"
                    aria-label="Message"
                    placeholder="Plan, ask, build..."
                    enterKeyHint={touchKeyboard ? 'enter' : 'send'}
                    className="block h-[24px] max-h-[24px] min-h-0 min-w-0 flex-1 resize-none overflow-hidden bg-transparent text-[16px] leading-[24px] text-[#1a1a1a] outline-none placeholder:text-[#b0b0b0]"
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
                  <ApprovalModePicker value={approvalMode} onChange={changeApprovalMode} returnFocus={textareaRef} />
                </div>
              ) : null}
            </div>
            <RoundIcon
              label={expanded ? 'Microphone' : 'Voice input'}
              tone="muted"
              onClick={expanded ? focusMessage : expand}
            >
              <Mic className="size-5" aria-hidden="true" />
            </RoundIcon>
            {expanded && canSend ? (
              <button
                type="submit"
                aria-label="Send message"
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#111111] text-white"
              >
                <ArrowUp className="size-5" aria-hidden="true" />
              </button>
            ) : (
              <RoundIcon label={expanded ? 'Voice' : 'Speak'} tone="solid" onClick={expanded ? focusMessage : expand}>
                <WaveformIcon />
              </RoundIcon>
            )}
          </form>
        </div>
      </div>
    </>
  )
}

function RoundIcon({
  label,
  tone,
  onClick,
  children,
}: {
  label: string
  tone: 'muted' | 'solid'
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-full',
        tone === 'solid' ? 'bg-[#111111] text-white' : 'bg-[#e8e8e8] text-[#949498]',
      )}
    >
      {children}
    </button>
  )
}

/** How far the on-screen keyboard covers the layout viewport, so the bar sits above it. */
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
      setInset(0)
    }
  }, [active])
  return inset
}
