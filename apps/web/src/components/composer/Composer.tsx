import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { Cpu, FileText, FoldVertical, ImagePlus, Shield, Slash, Sparkles, Square, SquarePen } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { clearMessagePinKeyboard, markMessagePinFromKeyboard } from '@/components/ui/pin-scroll'
import { useAutosizeTextarea } from '@/hooks/use-autosize-textarea'
import { useKeyboardInset } from '@/hooks/use-keyboard-inset'
import { useMediaQuery } from '@/hooks/use-media-query'
import { finishImage, startImage } from '@/lib/images'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import type { ApprovalMode, ImageDraft } from '@/types'
import { DraftAttachments } from '@/components/chat/ImageAttachments'
import { PlusLarge } from '@/components/common/icons'
import { ApprovalModePicker } from './ApprovalModePicker'
import { SendStopButton } from './SendStopButton'
import { approvalModeTitle } from './approval-modes'
import { CommandSheet } from './CommandSheet'
import { enterSends, TOUCH_KEYBOARD_QUERY } from './composer-keys'
import { ModelPicker } from './ModelPicker'
import { ComposerContext, ProjectLabel } from './ComposerContext'
import { BranchLabel, ProjectContext } from './ProjectPicker'
import { SlashMenu } from './SlashMenu'
import { filterSlashItems, slashQuery, useContextUsage, usePiCommands, type SlashItem } from './slash-commands'

const MAX_IMAGES = 6

/**
 * Two tiers, one object: a tray-tinted frame, and 6px in, the project line and a white card.
 * The card holds attached images, the message, and a row with "+" (attach images, commands) on
 * the left and the model and a round button on the right that turns from send into stop.
 * The project and branch sit inside the tray, above the card, in a new chat and a thread alike
 * (switchable before the first message, read-only after), with any error at the right of that line.
 * Typing "/" opens a command menu under a new chat's tray and over a thread's.
 */
export function Composer() {
  const {
    activeSessionId,
    activeSession,
    projects,
    newChatProject,
    isWorking,
    messages,
    models,
    modelsLoaded,
    model,
    setModel,
    thinkingLevel,
    setThinkingLevel,
    approvalMode,
    setApprovalMode,
    sendMessage,
    stop,
    compact,
    startNewChat,
  } = useChat()
  const [draft, setDraft] = useState('')
  const [images, setImages] = useState<ImageDraft[]>([])
  const [sending, setSending] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The draft the user closed the slash menu on with Escape; it stays closed until the text changes. */
  const [slashDismissed, setSlashDismissed] = useState<string | null>(null)
  const [slashIndex, setSlashIndex] = useState(0)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [modelRequest, setModelRequest] = useState(0)
  const [approvalRequest, setApprovalRequest] = useState(0)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const submitKind = useRef<'keyboard' | 'pointer'>('pointer')
  const fileRef = useRef<HTMLInputElement>(null)
  const isPhone = useMediaQuery('(max-width: 767px)')
  const touchKeyboard = useMediaQuery(TOUCH_KEYBOARD_QUERY)
  useAutosizeTextarea(textareaRef, draft)

  const isNew = activeSessionId === null
  const selected = models.find((item) => item.id === model)
  const canAttach = Boolean(selected?.images)

  // Put the cursor in the box when switching chats (skipped on touch screens, where it pops the keyboard).
  useEffect(() => {
    if (window.matchMedia('(pointer: fine)').matches) textareaRef.current?.focus()
  }, [activeSessionId])

  // While the chat answers a background event, one message can be sent; it goes once that is done.
  const waking = activeSession?.runKind === 'wake'
  const waitingMessage = messages.some((item) => item.role === 'user' && item.status === 'pending')
  const busy = sending || (isWorking && !(waking && !waitingMessage))
  const noModels = modelsLoaded && models.length === 0
  const ready = images.filter((image) => image.state === 'done')
  const preparing = images.some((image) => image.state === 'processing')
  const hasContent = draft.trim().length > 0 || ready.length > 0
  const showStop = isWorking && activeSessionId !== null && !(waking && hasContent && !waitingMessage)
  const canSend = hasContent && !busy && !preparing && model !== null
  const project = isNew ? null : projects.find((item) => item.id === activeSession?.projectId)
  const notice = error ?? (noModels ? 'No models yet. Add an API key in Settings → Models.' : null)
  const attachDisabledReason = !canAttach
    ? `${selected?.name ?? 'This model'} cannot read images`
    : images.length >= MAX_IMAGES
      ? `Attach at most ${MAX_IMAGES} images`
      : null

  // Phones: a pill that opens in place (DESIGN.md → Phone → Chat). It stays open while there is anything to
  // send, an error to read, or a new chat to place; otherwise it closes when focus has really left.
  const [phoneOpen, setPhoneOpen] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const pressingInside = useRef(false)
  const phoneExpanded = isNew || phoneOpen || hasContent || images.length > 0 || error !== null
  // Read by the delayed close, which runs after this render's values may have changed.
  const keepOpen = useRef(false)
  const mustStayOpen = isNew || hasContent || images.length > 0 || error !== null
  useEffect(() => {
    keepOpen.current = mustStayOpen
  }, [mustStayOpen])
  const keyboardInset = useKeyboardInset(isPhone && phoneExpanded)

  const query = slashQuery(draft)
  const slashOpen = query !== null && draft !== slashDismissed
  const [slashShown, setSlashShown] = useState(false)
  if (slashOpen && !slashShown) setSlashShown(true)
  const catalogOpen = slashOpen || sheetOpen
  const projectId = activeSession?.projectId ?? newChatProject?.id ?? null
  const { commands: piCommands, loading: commandsLoading } = usePiCommands(projectId, catalogOpen)
  const usage = useContextUsage(activeSessionId, catalogOpen)

  const slashItems = useMemo<SlashItem[]>(() => {
    const percent = usage?.percent != null ? Math.round(usage.percent) : null
    const items: SlashItem[] = []
    // A new chat has nothing to compact yet.
    if (!isNew) {
      items.push({
        id: 'compact',
        trigger: 'compact',
        label: 'Compact',
        description: `Summarize earlier turns to free up context${percent !== null ? ` (${percent}% full)` : ''}`,
        icon: FoldVertical,
        group: 'Commands',
        disabledReason: busy ? 'Wait for the agent to finish' : null,
        action: { type: 'run', run: compact },
      })
    }
    items.push(
      {
        id: 'model',
        trigger: 'model',
        label: 'Model',
        description: selected ? `Switch the model (now ${selected.name})` : 'Switch the model',
        icon: Cpu,
        group: 'Commands',
        disabledReason: models.length === 0 ? 'No models yet' : null,
        action: { type: 'run', run: () => setModelRequest((count) => count + 1) },
      },
      {
        id: 'permissions',
        trigger: 'permissions',
        label: 'Permissions',
        description: `How actions are approved (now ${approvalModeTitle(approvalMode)})`,
        icon: Shield,
        group: 'Commands',
        action: { type: 'run', run: () => setApprovalRequest((count) => count + 1) },
      },
      {
        id: 'new',
        trigger: 'new',
        label: 'New chat',
        description: 'Start a blank chat in the same project',
        icon: SquarePen,
        group: 'Commands',
        action: { type: 'run', run: () => startNewChat(projectId ?? undefined) },
      },
      {
        id: 'images',
        trigger: 'images',
        label: 'Attach images',
        description: 'Add photos or screenshots to this message',
        icon: ImagePlus,
        group: 'Commands',
        disabledReason: attachDisabledReason,
        action: { type: 'run', run: () => fileRef.current?.click() },
      },
    )
    if (isWorking && activeSessionId) {
      items.push({
        id: 'stop',
        trigger: 'stop',
        label: 'Stop',
        description: 'Interrupt the current turn',
        icon: Square,
        group: 'Commands',
        action: { type: 'run', run: stop },
      })
    }
    for (const command of piCommands) {
      const skill = command.kind === 'skill'
      items.push({
        id: `${command.kind}:${command.name}`,
        trigger: command.name,
        label: skill ? command.name.slice('skill:'.length) : command.name,
        description: command.description,
        hint: command.argumentHint,
        icon: skill ? Sparkles : FileText,
        group: skill ? 'Skills' : 'Prompts',
        action: { type: 'insert', text: `/${command.name} ` },
      })
    }
    return items
  }, [
    activeSessionId,
    approvalMode,
    attachDisabledReason,
    busy,
    compact,
    isNew,
    isWorking,
    models.length,
    piCommands,
    projectId,
    selected,
    startNewChat,
    stop,
    usage,
  ])
  const visibleSlash = useMemo(
    () => (slashOpen ? filterSlashItems(slashItems, query ?? '') : []),
    [slashItems, slashOpen, query],
  )
  const activeSlash = Math.min(slashIndex, Math.max(visibleSlash.length - 1, 0))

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
    const keyboard = submitKind.current === 'keyboard'
    submitKind.current = 'pointer'
    const content = draft.trim()
    if (!hasContent || busy || preparing) return
    if (keyboard) markMessagePinFromKeyboard()
    else clearMessagePinKeyboard()
    const sentImages = ready
    setSending(true)
    setError(null)
    setDraft('')
    setImages([])
    try {
      await sendMessage(content, sentImages)
      for (const image of images) URL.revokeObjectURL(image.preview)
    } catch (reason) {
      clearMessagePinKeyboard()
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

  async function changeApprovalMode(next: ApprovalMode) {
    setError(null)
    try {
      await setApprovalMode(next)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not change permissions.'))
    }
  }

  function focusText(caret?: number) {
    requestAnimationFrame(() => {
      const node = textareaRef.current
      if (!node) return
      node.focus()
      const at = caret ?? node.value.length
      node.setSelectionRange(at, at)
    })
  }

  /** Runs a desk command, or types a pi skill or prompt template into the box for the user to finish. */
  async function chooseCommand(item: SlashItem) {
    if (item.disabledReason) {
      setError(`${item.label}: ${item.disabledReason.toLowerCase()}.`)
      return
    }
    setError(null)
    setSlashIndex(0)
    if (item.action.type === 'insert') {
      const text = item.action.text
      setDraft(text)
      focusText(text.length)
      return
    }
    // Clear only the "/command" the user typed; anything else in the box stays.
    setDraft((current) => (slashQuery(current) !== null ? '' : current))
    try {
      await item.action.run()
    } catch (reason) {
      setError(errorMessage(reason, `Could not run ${item.label.toLowerCase()}.`))
    }
  }

  function openCommands() {
    if (isPhone) {
      setSheetOpen(true)
      return
    }
    setSlashDismissed(null)
    setSlashIndex(0)
    setDraft((current) => (current.trim() ? current : '/'))
    focusText()
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (slashOpen && !event.nativeEvent.isComposing) {
      const count = visibleSlash.length
      if (event.key === 'ArrowDown' && count) {
        event.preventDefault()
        setSlashIndex((activeSlash + 1) % count)
        return
      }
      if (event.key === 'ArrowUp' && count) {
        event.preventDefault()
        setSlashIndex((activeSlash - 1 + count) % count)
        return
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && count) {
        event.preventDefault()
        void chooseCommand(visibleSlash[activeSlash])
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setSlashDismissed(draft)
        return
      }
    }
    if (
      enterSends(
        { key: event.key, shiftKey: event.shiftKey, isComposing: event.nativeEvent.isComposing },
        touchKeyboard,
      )
    ) {
      event.preventDefault()
      submitKind.current = 'keyboard'
      void submit()
    }
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'))
    if (files.length === 0) return
    event.preventDefault()
    void addFiles(files)
  }

  /**
   * Closes the phone pill once focus has left it for good. A tap on a control inside it blurs the message on
   * iOS before the click lands, so a press that started inside keeps it open, and so does any open sheet
   * (the model, permissions, and + sheets render outside the card).
   */
  function settlePhone(delay = 120) {
    window.setTimeout(() => {
      if (pressingInside.current || keepOpen.current) return
      if (document.querySelector('[role="dialog"]')) return
      if (formRef.current?.contains(document.activeElement)) return
      setPhoneOpen(false)
    }, delay)
  }

  useEffect(() => {
    if (!isPhone || !phoneOpen) return
    // A tap outside (the transcript, the bar) lets the keyboard go, and the pill closes if it is empty.
    function onPointerDown(event: PointerEvent) {
      if (formRef.current?.contains(event.target as Node)) return
      if (document.querySelector('[role="dialog"]')) return
      textareaRef.current?.blur()
      settlePhone(0)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    return () => document.removeEventListener('pointerdown', onPointerDown, true)
  }, [isPhone, phoneOpen])

  // Clicking the padding or the row's gaps should still focus the text.
  function onBoxClick(event: MouseEvent<HTMLFormElement>) {
    const target = event.target as HTMLElement
    if (target === event.currentTarget || target.dataset.focusText !== undefined) textareaRef.current?.focus()
  }

  const fileInput = (
    <input
      ref={fileRef}
      type="file"
      name="images"
      accept="image/png,image/jpeg,image/webp,image/gif"
      multiple
      hidden
      onChange={(event) => {
        if (event.target.files) void addFiles(event.target.files)
        event.target.value = ''
      }}
    />
  )

  const commandSheet = isPhone ? (
    <CommandSheet
      open={sheetOpen}
      onOpenChange={setSheetOpen}
      items={slashItems}
      loading={commandsLoading}
      attachDisabledReason={attachDisabledReason}
      onAttach={() => fileRef.current?.click()}
      onChoose={(item) => void chooseCommand(item)}
    />
  ) : null

  if (isPhone) {
    const placeholder = isNew ? 'Ask, plan, or build something' : 'Follow up…'
    return (
      <div style={keyboardInset ? { paddingBottom: keyboardInset } : undefined}>
        <div data-slot="composer" className="relative">
          {slashShown ? (
            <SlashMenu
              open={slashOpen}
              side={isNew ? 'bottom' : 'top'}
              items={visibleSlash}
              activeIndex={activeSlash}
              query={query ?? ''}
              loading={commandsLoading}
              onHover={setSlashIndex}
              onChoose={(item) => void chooseCommand(item)}
              onExited={() => setSlashShown(false)}
            />
          ) : null}
          {/* One surface (DESIGN.md → Phone → Chat composer). Shut, it is one row. Open, the card grows upward:
              the message area appears above the row, while + and send stay where they were. */}
          <form
            ref={formRef}
            data-slot="composer-frame"
            data-phone-composer=""
            data-expanded={phoneExpanded ? 'true' : 'false'}
            onPointerDown={() => {
              pressingInside.current = true
              setPhoneOpen(true)
            }}
            onPointerUp={() => window.setTimeout(() => (pressingInside.current = false), 200)}
            onPointerCancel={() => (pressingInside.current = false)}
            onClick={onBoxClick}
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              void submit()
            }}
            className={cn(
              'relative overflow-hidden rounded-[25px] border border-border bg-card transition-shadow duration-300 ease-(--ease-continuity)',
              phoneExpanded && 'shadow-(--shadow-composer)',
            )}
          >
            {/* The message lives up here in both states, so focus never moves to another node; shut, the row is
                0fr tall. A grid row from 0fr to 1fr lets the card's height follow the text with no measuring. */}
            <div
              className={cn(
                'grid transition-[grid-template-rows] duration-300 ease-(--ease-continuity) motion-reduce:transition-none',
                phoneExpanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
              )}
            >
              <div className="min-h-0 overflow-hidden">
                <div
                  data-focus-text
                  className={cn(
                    'px-3.5 pt-3 transition-[opacity,translate] duration-300 ease-(--ease-continuity) motion-reduce:translate-y-0',
                    phoneExpanded ? 'translate-y-0 opacity-100' : 'translate-y-2 opacity-0',
                  )}
                >
                  {isNew ? (
                    <div className="-mx-1.5 -mt-1">
                      <ComposerContext notice={notice}>
                        <ProjectContext />
                      </ComposerContext>
                    </div>
                  ) : notice ? (
                    <p role="alert" className="pb-1.5 text-footnote text-destructive">
                      {notice}
                    </p>
                  ) : null}
                  {images.length ? (
                    <div className="pb-2">
                      <DraftAttachments images={images} onRemove={removeImage} />
                    </div>
                  ) : null}
                  <textarea
                    ref={textareaRef}
                    rows={2}
                    value={draft}
                    placeholder={placeholder}
                    aria-label="Message"
                    name="message"
                    data-slot="composer-input"
                    role="combobox"
                    aria-expanded={slashOpen}
                    aria-controls={slashOpen ? 'slash-menu' : undefined}
                    aria-activedescendant={
                      slashOpen && visibleSlash[activeSlash] ? `slash-${visibleSlash[activeSlash].id}` : undefined
                    }
                    aria-autocomplete="list"
                    enterKeyHint={touchKeyboard ? 'enter' : 'send'}
                    // Callout (16px); two lines open, growing to 240px. At 16px iOS does not zoom into the field.
                    className="block field-sizing-content max-h-[240px] min-h-[42px] w-full resize-none overflow-y-auto bg-transparent text-callout text-foreground outline-none placeholder:text-muted-foreground"
                    onFocus={() => setPhoneOpen(true)}
                    onBlur={() => settlePhone()}
                    onChange={(event) => {
                      setDraft(event.target.value)
                      setSlashIndex(0)
                      if (slashDismissed !== null) setSlashDismissed(null)
                      if (error) setError(null)
                    }}
                    onKeyDown={onKeyDown}
                    onPaste={onPaste}
                  />
                </div>
              </div>
            </div>

            {/* The row. + and send never move. Shut, the placeholder stands in for the message (a tap focuses the
                real one above, inside the same gesture, so iOS opens the keyboard); open, the model picker takes
                its place beside send. Permissions are inside the model sheet on phones. */}
            <div data-slot="composer-toolbar" className="flex h-12 items-center gap-1 px-2">
              <button
                type="button"
                aria-label="Attach images or run a command"
                aria-haspopup="dialog"
                aria-expanded={sheetOpen}
                onClick={() => setSheetOpen(true)}
                className="flex size-8 shrink-0 items-center justify-center rounded-full bg-control-fill text-muted-foreground transition-colors active:bg-foreground/12 active:duration-0 aria-expanded:bg-foreground/12 relative after:absolute after:-inset-1.5"
              >
                <PlusLarge className="size-4" strokeWidth={2} />
              </button>
              <div className="relative flex min-w-0 flex-1 items-center self-stretch">
                <button
                  type="button"
                  tabIndex={-1}
                  aria-hidden="true"
                  onClick={() => {
                    setPhoneOpen(true)
                    textareaRef.current?.focus()
                  }}
                  className={cn(
                    'absolute inset-0 truncate px-1.5 text-left text-callout text-muted-foreground transition-opacity duration-200 ease-(--ease-continuity)',
                    phoneExpanded ? 'pointer-events-none opacity-0' : 'opacity-100',
                  )}
                >
                  {placeholder}
                </button>
                <div
                  inert={phoneExpanded ? undefined : true}
                  className={cn(
                    'ml-auto flex min-w-0 transition-[opacity,translate] duration-300 ease-(--ease-continuity) motion-reduce:translate-x-0',
                    phoneExpanded ? 'translate-x-0 opacity-100' : 'pointer-events-none translate-x-2 opacity-0',
                  )}
                >
                  <ModelPicker
                    models={models}
                    value={model}
                    onChange={setModel}
                    thinkingLevel={thinkingLevel}
                    onThinkingLevelChange={setThinkingLevel}
                    openRequest={modelRequest + approvalRequest}
                    approval={{ value: approvalMode, onChange: (mode) => void changeApprovalMode(mode) }}
                  />
                </div>
              </div>
              <SendStopButton
                showStop={showStop}
                canSend={canSend}
                stopping={stopping}
                onStop={() => void onStop()}
                className="size-8 rounded-full border-0"
              />
            </div>
          </form>
        </div>
        {fileInput}
        {commandSheet}
      </div>
    )
  }

  return (
    <div>
      {/* The slash menu's anchor: the whole tray, so a menu opening upward clears the context line inside it. */}
      <div data-slot="composer" className="relative">
        {slashShown ? (
          <SlashMenu
            open={slashOpen}
            side={isNew ? 'bottom' : 'top'}
            items={visibleSlash}
            activeIndex={activeSlash}
            query={query ?? ''}
            loading={commandsLoading}
            onHover={setSlashIndex}
            onChoose={(item) => void chooseCommand(item)}
            onExited={() => setSlashShown(false)}
          />
        ) : null}

        {/* Two tiers, one object. The dock measures this tray: context and card stay inside it in both states. */}
        <div
          data-slot="composer-frame"
          onDragOver={(event) => {
            if (event.dataTransfer.types.includes('Files')) event.preventDefault()
          }}
          onDrop={(event) => {
            if (!event.dataTransfer.files.length) return
            event.preventDefault()
            void addFiles(event.dataTransfer.files)
          }}
          className="relative rounded-(--radius-composer) bg-shell p-1.5 shadow-(--shadow-composer) ring-1 ring-ink/8 transition-[box-shadow] duration-200 focus-within:ring-ink/14"
        >
          {/* Where this chat runs, inside the tray on both pages; notices at its right. */}
          <ComposerContext notice={notice}>
            {isNew ? (
              <ProjectContext />
            ) : project ? (
              <>
                <ProjectLabel name={project.name} path={project.workspacePath} />
                {project.branch ? <BranchLabel branch={project.branch} /> : null}
              </>
            ) : null}
          </ComposerContext>

          {/* The white card, 6px in: attachments, the message, and the controls. Its corners stay concentric. */}
          <form
            onClick={onBoxClick}
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              void submit()
            }}
            // The card is only an edge: two blocks inside it own their own padding.
            className="relative rounded-[calc(var(--radius-composer)-6px)] bg-card shadow-(--shadow-card) ring-1 ring-ink/7"
          >
            {/* Block one, the text: 8px above and below, 12px on the sides. */}
            <div data-slot="composer-input-block" data-focus-text className="px-3 py-2">
              <DraftAttachments images={images} onRemove={removeImage} />

              <textarea
                ref={textareaRef}
                rows={1}
                value={draft}
                placeholder={isNew ? 'Ask, plan, or build something' : 'Send follow-up'}
                aria-label="Message"
                name="message"
                // 15px on every screen; index.css leaves it out of the 16px phone floor (iOS zoom is handled in index.html).
                data-slot="composer-input"
                role="combobox"
                aria-expanded={slashOpen}
                aria-controls={slashOpen ? 'slash-menu' : undefined}
                aria-activedescendant={
                  slashOpen && visibleSlash[activeSlash] ? `slash-${visibleSlash[activeSlash].id}` : undefined
                }
                aria-autocomplete="list"
                enterKeyHint={touchKeyboard ? 'enter' : 'send'}
                // A new chat and a thread both rest at one 24px line, so the card stays the same height when the
                // first message docks it. The field still grows with the draft up to 240px.
                className={cn(
                  'block field-sizing-content max-h-[240px] min-h-[24px]',
                  'w-full resize-none overflow-y-auto bg-transparent px-0 py-0 text-[15px] leading-[24px] outline-none placeholder:text-muted-foreground/80',
                )}
                onChange={(event) => {
                  setDraft(event.target.value)
                  setSlashIndex(0)
                  // Escape closes the menu for the draft as it was; any edit opens it again, so deleting
                  // back to an empty box and typing "/" always brings it up.
                  if (slashDismissed !== null) setSlashDismissed(null)
                  if (error) setError(null)
                }}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
              />
            </div>

            {/* Block two, the controls: 8px on every side. */}
            <div data-slot="composer-toolbar" data-focus-text className="flex items-center gap-1.5 p-2">
              {fileInput}
              {isPhone ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-xs"
                  aria-label="Attach images or run a command"
                  aria-haspopup="dialog"
                  aria-expanded={sheetOpen}
                  onClick={() => setSheetOpen(true)}
                  className={plusClass}
                >
                  <PlusLarge className="size-4" strokeWidth={2} />
                </Button>
              ) : (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="secondary"
                        size="icon-xs"
                        aria-label="Attach images or run a command"
                        className={plusClass}
                      />
                    }
                  >
                    <PlusLarge className="size-3.5" strokeWidth={2} />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    side="top"
                    align="start"
                    sideOffset={8}
                    finalFocus={textareaRef}
                    className="w-60"
                  >
                    <DropdownMenuItem
                      disabled={attachDisabledReason !== null}
                      onClick={() => fileRef.current?.click()}
                      className="h-8 gap-2.5 px-2"
                    >
                      <ImagePlus className="text-foreground/70" />
                      <span className="flex min-w-0 flex-col">
                        <span>Attach images</span>
                        {attachDisabledReason ? (
                          <span className="truncate text-[11.5px] text-muted-foreground">{attachDisabledReason}</span>
                        ) : null}
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={openCommands} className="h-8 gap-2.5 px-2">
                      <Slash className="text-foreground/70" />
                      Commands
                      <DropdownMenuShortcut>/</DropdownMenuShortcut>
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}

              <ApprovalModePicker
                value={approvalMode}
                onChange={changeApprovalMode}
                returnFocus={textareaRef}
                openRequest={approvalRequest}
              />

              <div data-focus-text className="min-w-0 flex-1" />

              <ModelPicker
                models={models}
                value={model}
                onChange={setModel}
                thinkingLevel={thinkingLevel}
                onThinkingLevelChange={setThinkingLevel}
                openRequest={modelRequest}
              />

              <SendStopButton
                showStop={showStop}
                canSend={canSend}
                stopping={stopping}
                onStop={() => void onStop()}
                className={actionClass}
              />
            </div>
          </form>
        </div>
      </div>

      {commandSheet}
    </div>
  )
}

const actionClass = 'size-8 rounded-full border-0 md:size-6'
const plusClass = cn(
  actionClass,
  'bg-secondary text-foreground/65 hover:bg-surface-active hover:text-foreground aria-expanded:bg-surface-active aria-expanded:text-foreground',
)
