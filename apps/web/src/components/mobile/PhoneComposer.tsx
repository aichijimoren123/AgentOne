import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'
import { ArrowUp, Mic, Plus } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { DraftAttachments } from '@/components/chat/ImageAttachments'
import { ApprovalModePicker } from '@/components/composer/ApprovalModePicker'
import { enterSends, TOUCH_KEYBOARD_QUERY } from '@/components/composer/composer-keys'
import { ProjectContext } from '@/components/composer/ProjectPicker'
import { useAutosizeTextarea } from '@/hooks/use-autosize-textarea'
import { useMediaQuery } from '@/hooks/use-media-query'
import { prefersReducedMotion, useReducedMotion } from '@/hooks/use-reduced-motion'
import { finishImage, startImage } from '@/lib/images'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import type { ApprovalMode, ImageDraft } from '@/types'
import { WaveformIcon } from './phone-controls'
import {
  morphFromHeights,
  playPhoneComposerMotion,
  type Box,
  type ComposerFlight,
  type PhoneComposerMotionSpec,
} from './phone-composer-motion'

const MAX_IMAGES = 6

type PhoneComposerProps = {
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
}

type FlightDirection = 'open' | 'close'

/**
 * The session-list composer. One surface: a bottom pill that grows in place into a single card.
 * Project, branch, and approval are the existing controls, inside the card. There is no outer tray.
 * The desktop composer is a different component and is not used here.
 *
 * The shell is the same element in both states. While it moves, layout stays the card and a
 * transform scales that box between the two measured rects (see phone-composer-motion).
 */
export function PhoneComposer({ expanded, onExpandedChange }: PhoneComposerProps) {
  const { model, models, approvalMode, setApprovalMode, sendMessage, startNewChat } = useChat()
  const [draft, setDraft] = useState('')
  const [images, setImages] = useState<ImageDraft[]>([])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [motion, setMotion] = useState<FlightDirection | 'idle'>('idle')
  const [pillContentHeight, setPillContentHeight] = useState(0)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const imagesRef = useRef(images)
  const shellRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLDivElement>(null)
  const pillButtonRef = useRef<HTMLButtonElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const backdropRef = useRef<HTMLButtonElement>(null)
  const strokeRef = useRef<HTMLDivElement>(null)
  const fromBox = useRef<Box | null>(null)
  const pillHeightRef = useRef(52)
  const cardHeightRef = useRef(0)
  const interruptingRef = useRef(false)
  const flightRef = useRef<ComposerFlight | null>(null)
  const generationRef = useRef(0)
  const reduced = useReducedMotion()
  const moving = motion !== 'idle'
  // Reduced motion snaps the box and only fades, so the layout can jump to the destination.
  // Otherwise the shell stays the card until the scale has landed on the pill.
  const cardLayout = expanded || (moving && !reduced)
  const showPill = !expanded || moving
  const showCard = expanded || moving
  const showStroke = moving && !reduced
  const keyboardActive = expanded && motion === 'idle'
  const keyboardInset = useKeyboardInset(keyboardActive)
  const lift = keyboardActive ? keyboardInset : 0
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

  useLayoutEffect(() => {
    if (motion === 'idle') {
      flightRef.current?.cancel()
      flightRef.current = null
      return
    }
    const shell = shellRef.current
    const inner = innerRef.current
    const from = fromBox.current
    if (!shell || !inner || !from || from.width < 1 || from.height < 1) {
      setMotion('idle')
      return
    }
    flightRef.current?.cancel()
    const layout = readBox(shell)
    if (layout.width < 1 || layout.height < 1) {
      setMotion('idle')
      return
    }

    const interrupting = interruptingRef.current
    if (!interrupting && motion === 'open') pillHeightRef.current = from.height
    cardHeightRef.current = layout.height
    const pillHeight = pillHeightRef.current
    const cardHeight = cardHeightRef.current
    const toMorph = motion === 'open' ? 1 : 0
    const fromMorph = interrupting ? morphFromHeights(from.height, pillHeight, cardHeight) : motion === 'open' ? 0 : 1
    const pillBox: Box = {
      left: layout.left,
      width: layout.width,
      height: pillHeight,
      top: layout.top + layout.height - pillHeight,
    }
    const to = motion === 'open' ? layout : pillBox
    const reducedMotion = prefersReducedMotion()
    const spec: PhoneComposerMotionSpec = {
      layout,
      from,
      to,
      fromMorph,
      toMorph,
      pillHeight,
      reduced: reducedMotion,
    }
    if (
      !reducedMotion &&
      Math.abs(from.height - to.height) < 1 &&
      Math.abs(from.top - to.top) < 1 &&
      Math.abs(from.width - to.width) < 1
    ) {
      setMotion('idle')
      return
    }

    const generation = ++generationRef.current
    const flight = playPhoneComposerMotion(
      {
        shell,
        inner,
        pill: pillRef.current,
        card: cardRef.current,
        backdrop: backdropRef.current,
        stroke: strokeRef.current,
      },
      spec,
    )
    flightRef.current = flight
    if (!flight.running) {
      setMotion('idle')
      return
    }
    void flight.finished.then(() => {
      if (generationRef.current !== generation) return
      const closing = motion === 'close'
      flushSync(() => setMotion('idle'))
      if (closing) requestAnimationFrame(() => pillButtonRef.current?.focus({ preventScroll: true }))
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
      const shell = shellRef.current
      if (!shell) {
        onExpandedChange(direction === 'open')
        return
      }
      const box = readBox(shell)
      fromBox.current = box
      interruptingRef.current = motion !== 'idle'
      if (!interruptingRef.current && direction === 'open') {
        pillHeightRef.current = box.height
        const content = pillButtonRef.current?.getBoundingClientRect().height ?? 0
        if (content > 0) setPillContentHeight(content)
      }
      setMotion(direction)
      onExpandedChange(direction === 'open')
    },
    [motion, onExpandedChange],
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

  return (
    <>
      {expanded || moving ? (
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
          <div
            ref={shellRef}
            data-phone-composer=""
            data-expanded={expanded ? 'true' : 'false'}
            data-phone-composer-card={expanded ? '' : undefined}
            data-motion={moving ? motion : undefined}
            className={cn(
              'border border-[#e3e3e3] bg-white',
              cardLayout ? 'rounded-[20px] shadow-(--shadow-composer)' : 'rounded-full',
              moving && 'overflow-clip',
              showStroke && '[overflow-clip-margin:1px]',
            )}
          >
            <div ref={innerRef} className="relative">
              {showCard ? (
                <div
                  ref={cardRef}
                  aria-hidden={expanded ? undefined : true}
                  className={cn(!cardLayout && 'absolute inset-x-0 bottom-0')}
                >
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
                      <p role="alert" className="px-4 text-[12px] leading-5 text-destructive">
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
                        className="block max-h-[240px] min-h-[72px] w-full resize-none bg-transparent text-[16px] leading-6 text-[#1a1a1a] outline-none placeholder:text-[#b0b0b0]"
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
                      <ApprovalModePicker
                        value={approvalMode}
                        onChange={changeApprovalMode}
                        returnFocus={textareaRef}
                      />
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
                          <span className="flex size-9 items-center justify-center rounded-full bg-[#111111] text-white">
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
                          <span className="flex size-9 items-center justify-center rounded-full bg-[#111111] text-white">
                            <WaveformIcon />
                          </span>
                        </button>
                      )}
                    </div>
                  </form>
                </div>
              ) : null}
              {showPill ? (
                <div
                  ref={pillRef}
                  className={cn(!cardLayout ? undefined : 'pointer-events-none absolute inset-x-0 bottom-0')}
                  style={!cardLayout || pillContentHeight <= 0 ? undefined : { height: pillContentHeight }}
                >
                  <button
                    ref={pillButtonRef}
                    type="button"
                    data-new-chat-bar={expanded ? undefined : ''}
                    aria-expanded={expanded ? undefined : false}
                    aria-hidden={expanded ? true : undefined}
                    tabIndex={expanded ? -1 : undefined}
                    onClick={expanded ? undefined : expand}
                    className={cn(
                      'flex min-h-[52px] w-full items-center gap-2 rounded-full px-1.5 text-left',
                      cardLayout && 'h-full',
                    )}
                  >
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#e8e8e8] text-[#a0a0a4]">
                      <Plus className="size-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[16px] text-[#b0b0b0]">Plan, ask, build...</span>
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#e8e8e8] text-[#949498]">
                      <Mic className="size-5" aria-hidden="true" />
                    </span>
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#111111] text-white">
                      <WaveformIcon />
                    </span>
                  </button>
                </div>
              ) : null}
              {showStroke ? (
                <div
                  ref={strokeRef}
                  aria-hidden="true"
                  className="pointer-events-none absolute box-border border border-[#e3e3e3]"
                  style={{ inset: -1 }}
                />
              ) : null}
            </div>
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
      className="flex size-11 items-center justify-center text-[#1a1a1a]"
    >
      {children}
    </button>
  )
}

function readBox(node: HTMLElement): Box {
  const rect = node.getBoundingClientRect()
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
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
      setInset(0)
    }
  }, [active])
  return inset
}
