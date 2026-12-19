import { useContext, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { flushSync } from 'react-dom'
import { errorMessage } from '@/api/client'
import { DraftFiles } from '@/components/chat/FileAttachments'
import { DraftAttachments } from '@/components/chat/ImageAttachments'
import { enterSends, TOUCH_KEYBOARD_QUERY } from '@/components/composer/composer-keys'
import { useFileDrafts } from '@/components/composer/file-drafts'
import { ModelPicker } from '@/components/composer/ModelPicker'
import { PHONE_MESSAGE_CLASS, phoneMessageA11y } from '@/components/composer/phone-composer'
import { PhoneComposerSurface, PhonePlusButton } from '@/components/composer/PhoneComposerSurface'
import { ProjectContext } from '@/components/composer/ProjectPicker'
import { SendStopButton } from '@/components/composer/SendStopButton'
import { useAutosizeTextarea } from '@/hooks/use-autosize-textarea'
import { useKeyboardDismissed, useKeyboardInset } from '@/hooks/use-keyboard-inset'
import { useMediaQuery } from '@/hooks/use-media-query'
import { isComposerImage } from '@/lib/attachments'
import { finishImage, startImage } from '@/lib/images'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { composerDraftKey, EMPTY_IMAGE_DRAFTS, useComposerDrafts } from '@/state/composer-draft-store'
import { usePrefs } from '@/state/prefs'
import { TerminalContext } from '@/state/terminal-context'
import type { ImageDraft } from '@/types'

const MAX_IMAGES = 6
/** How long after the photo picker closes a tap on the dimmed list is still the picker's, not the person's. */
const PICKER_SETTLE_MS = 600

type PhoneComposerProps = {
  expanded: boolean
  onExpandedChange: (expanded: boolean) => void
}

/**
 * The workspaces and session-list composer: the same surface as the chat page's (`PhoneComposerSurface`),
 * floating over the list. Opening it starts a new chat in this workspace and dims the list; the card shows the
 * project, the message, and the model. Permissions are the chat's, set from its More menu, so a new chat starts
 * with the current default. Sending stays on the list.
 */
export function PhoneComposer({ expanded, onExpandedChange }: PhoneComposerProps) {
  const { model, models, setModel, thinkingLevel, setThinkingLevel, approvalMode, sendMessage, startNewChat } =
    useChat()
  const terminalId = useContext(TerminalContext)?.current?.id ?? null
  const draftKey = composerDraftKey(terminalId, null)
  const draft = useComposerDrafts((state) => state.texts[draftKey] ?? '')
  const images = useComposerDrafts((state) => state.images[draftKey] ?? EMPTY_IMAGE_DRAFTS)
  const setDraft = (next: string | ((current: string) => string)) =>
    useComposerDrafts.getState().setText(draftKey, next)
  const setImages = (update: (current: ImageDraft[]) => ImageDraft[]) =>
    useComposerDrafts.getState().setImages(draftKey, update)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileDrafts = useFileDrafts(draftKey, (_key, message) => setError(message))
  const [modelOpen, setModelOpen] = useState(false)
  const [backdropShown, setBackdropShown] = useState(expanded)
  const [wasExpanded, setWasExpanded] = useState(expanded)
  if (expanded !== wasExpanded) {
    setWasExpanded(expanded)
    if (expanded) setBackdropShown(true)
  }
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  /**
   * Until when a click on the backdrop is ignored. iOS can land a stray click on the page as its photo picker
   * closes, which shut the card on the images just chosen. Infinity while the picker is up.
   */
  const pickingUntil = useRef(0)
  const keyboardInset = useKeyboardInset(expanded)
  const touchKeyboard = useMediaQuery(TOUCH_KEYBOARD_QUERY)
  const sendKey = usePrefs((state) => state.sendKey)
  useAutosizeTextarea(textareaRef, draft)

  const selected = models.find((item) => item.id === model)
  const canAttach = Boolean(selected?.images)
  const ready = images.filter((image) => image.state === 'done')
  const preparing = images.some((image) => image.state === 'processing') || fileDrafts.uploading
  const hasContent = draft.trim().length > 0 || ready.length > 0 || fileDrafts.ready.length > 0
  const canSend = hasContent && !sending && !preparing && model !== null

  // The picker was dismissed without a choice. React has no prop for the input's `cancel` event.
  useEffect(() => {
    const input = fileRef.current
    if (!input) return
    const closed = () => {
      pickingUntil.current = Date.now() + PICKER_SETTLE_MS
    }
    input.addEventListener('cancel', closed)
    return () => input.removeEventListener('cancel', closed)
  }, [])

  useEffect(() => {
    if (!expanded) return
    const id = requestAnimationFrame(() => {
      if (document.activeElement !== textareaRef.current) textareaRef.current?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(id)
  }, [expanded])

  // Same as the chat page's card: iOS hides the keyboard without blurring the field, so the message kept focus
  // and the first tap only left it. When the keyboard goes, focus goes too; an empty card shuts, a draft stays.
  useKeyboardDismissed(expanded, () => {
    if (document.activeElement === textareaRef.current) textareaRef.current?.blur()
    if (!hasContent) onExpandedChange(false)
  })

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

  /** Pictures the model can see go in as images; anything else goes as a file (docs/plan/file-attachments.md §6). */
  async function addFiles(files: File[]) {
    const targetKey = draftKey
    // Chosen from the shut row, or the card was shut meanwhile: the attachments live in the card, so open it.
    if (files.length && !expanded) expand()
    const list = canAttach ? files.filter(isComposerImage) : []
    const others = files.filter((file) => !list.includes(file))
    if (others.length) {
      setError(null)
      fileDrafts.add(others, targetKey)
    }
    if (list.length === 0) return
    setError(null)
    const store = useComposerDrafts.getState()
    const currentImages = store.images[targetKey] ?? EMPTY_IMAGE_DRAFTS
    const room = MAX_IMAGES - currentImages.length
    if (list.length > room) setError(`Attach at most ${MAX_IMAGES} images.`)
    const drafts = list.slice(0, Math.max(0, room)).map((file) => ({ file, draft: startImage(file) }))
    store.setImages(targetKey, (current) => [...current, ...drafts.map((item) => item.draft)])
    await Promise.all(
      drafts.map(async ({ file, draft: image }) => {
        const done = await finishImage(image, file)
        useComposerDrafts
          .getState()
          .setImages(targetKey, (current) => current.map((item) => (item.id === image.id ? done : item)))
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
    const targetKey = draftKey
    const content = draft.trim()
    if (!canSend) return
    const clearedImages = images
    const sentImages = ready
    const store = useComposerDrafts.getState()
    setSending(true)
    setError(null)
    store.setText(targetKey, '')
    store.setImages(targetKey, () => [])
    const sentFiles = fileDrafts.files.filter((item) => item.state === 'done' && item.upload)
    fileDrafts.clear(targetKey)
    try {
      const uploads = sentFiles.map((item) => item.upload!)
      if (uploads.length) await sendMessage(content, sentImages, undefined, uploads)
      else await sendMessage(content, sentImages)
      for (const image of clearedImages) URL.revokeObjectURL(image.preview)
    } catch (reason) {
      const latest = useComposerDrafts.getState()
      latest.setText(targetKey, (current) => current || content)
      latest.setImages(targetKey, (current) => (current.length ? current : sentImages))
      fileDrafts.restore(sentFiles, targetKey)
      setError(errorMessage(reason, 'Could not send your message.'))
    } finally {
      setSending(false)
    }
  }

  function open() {
    if (!expanded) flushSync(() => expand())
    textareaRef.current?.focus({ preventScroll: true })
  }

  function pickAttachments() {
    if (!expanded) expand()
    pickingUntil.current = Number.POSITIVE_INFINITY
    fileRef.current?.click()
  }

  function pickerClosed() {
    pickingUntil.current = Date.now() + PICKER_SETTLE_MS
  }

  useEffect(() => {
    if (expanded || !backdropShown) return
    const timer = window.setTimeout(() => setBackdropShown(false), 350)
    return () => window.clearTimeout(timer)
  }, [expanded, backdropShown])

  /**
   * A tap on the card's padding, the gap above the message, or the empty middle of the row focuses the message,
   * so the keyboard comes up wherever the card is tapped, not only on the two lines of the field.
   */
  function onBoxClick(event: MouseEvent<HTMLFormElement>) {
    const target = event.target as HTMLElement
    if (target === event.currentTarget || target.dataset.focusText !== undefined) open()
  }

  return (
    <>
      {backdropShown ? (
        <button
          type="button"
          aria-label={expanded ? 'Close composer' : undefined}
          aria-hidden={!expanded || undefined}
          tabIndex={expanded ? undefined : -1}
          data-phone-composer-backdrop={expanded ? '' : undefined}
          className={cn(
            'fixed inset-0 z-20 bg-black/40 transition-opacity duration-300 ease-(--ease-continuity) starting:opacity-0 motion-reduce:duration-150',
            expanded ? 'opacity-100' : 'pointer-events-none opacity-0',
          )}
          onTransitionEnd={() => {
            if (!expanded) setBackdropShown(false)
          }}
          onPointerDown={() => {
            // A real press: the picker is long gone even if it never said so (no change or cancel event).
            if (pickingUntil.current === Number.POSITIVE_INFINITY) pickingUntil.current = 0
          }}
          onClick={() => {
            if (Date.now() < pickingUntil.current) return
            onExpandedChange(false)
          }}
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
          <PhoneComposerSurface
            data-phone-composer=""
            data-phone-composer-card={expanded ? '' : undefined}
            expanded={expanded}
            placeholder="Plan, ask, build..."
            onOpen={open}
            onClick={onBoxClick}
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              void submit()
            }}
            top={
              <>
                <div className="-mx-2.5 -mt-1 flex min-h-7 min-w-0 items-center pb-1.5 [&>button]:max-w-[58%] [&>button]:shrink-0 [&>span]:min-w-0 [&>span]:flex-1">
                  <ProjectContext />
                </div>
                {error ? (
                  <p role="alert" className="pb-1.5 text-footnote text-destructive">
                    {error}
                  </p>
                ) : null}
                {images.length ? (
                  <div className="pb-2">
                    <DraftAttachments images={images} onRemove={removeImage} />
                  </div>
                ) : null}
                {fileDrafts.files.length ? (
                  <div className="pb-2">
                    <DraftFiles files={fileDrafts.files} onRemove={fileDrafts.remove} />
                  </div>
                ) : null}
              </>
            }
            message={
              <textarea
                ref={textareaRef}
                rows={2}
                value={draft}
                name="message"
                aria-label="Message"
                placeholder="Plan, ask, build..."
                enterKeyHint={touchKeyboard ? 'enter' : 'send'}
                {...phoneMessageA11y(expanded)}
                className={PHONE_MESSAGE_CLASS}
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
                        metaKey: event.metaKey,
                        ctrlKey: event.ctrlKey,
                      },
                      touchKeyboard,
                      sendKey,
                    )
                  ) {
                    event.preventDefault()
                    void submit()
                  }
                }}
                onPaste={(event) => {
                  const files = [...event.clipboardData.files]
                  if (files.length === 0) return
                  event.preventDefault()
                  void addFiles(files)
                }}
              />
            }
            plus={<PhonePlusButton label="Attach photos or files" onClick={pickAttachments} />}
            picker={
              <ModelPicker
                models={models}
                value={model}
                onChange={setModel}
                thinkingLevel={thinkingLevel}
                onThinkingLevelChange={setThinkingLevel}
                open={modelOpen}
                onOpenChange={setModelOpen}
                fullAccess={approvalMode === 'full'}
              />
            }
            sendButton={
              <SendStopButton
                showStop={false}
                canSend={canSend}
                stopping={false}
                onStop={() => {}}
                className="size-8 rounded-full border-0"
              />
            }
          />
          <input
            ref={fileRef}
            type="file"
            // Any file: pictures the model can see become images, the rest go as files.
            name="attachments"
            multiple
            hidden
            onChange={(event) => {
              pickerClosed()
              if (event.target.files) void addFiles([...event.target.files])
              event.target.value = ''
            }}
          />
        </div>
      </div>
    </>
  )
}
