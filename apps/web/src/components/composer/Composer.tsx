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
import {
  ArrowUp,
  BookOpenText,
  Cpu,
  FileText,
  FoldVertical,
  GitPullRequestDraft,
  ImagePlus,
  Plus,
  Shield,
  Slash,
  Sparkles,
  Square,
  SquarePen,
} from 'lucide-react'
import { errorMessage } from '@/api/client'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useAutosizeTextarea } from '@/hooks/use-autosize-textarea'
import { useMediaQuery } from '@/hooks/use-media-query'
import { finishImage, startImage } from '@/lib/images'
import { useChat } from '@/state/chat-context'
import type { ApprovalMode, ImageDraft } from '@/types'
import { DraftAttachments } from '@/components/chat/ImageAttachments'
import { ApprovalModePicker } from './ApprovalModePicker'
import { approvalModeTitle } from './approval-modes'
import { CommandSheet } from './CommandSheet'
import { ModelPicker } from './ModelPicker'
import { TerminalChip } from './TerminalChip'
import { BranchLabel, ProjectContext } from './ProjectPicker'
import { SlashMenu } from './SlashMenu'
import { filterSlashItems, slashQuery, useContextUsage, usePiCommands, type SlashItem } from './slash-commands'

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
    prompt:
      'Review the uncommitted changes in this repository. Point out bugs, risky spots, and anything missing tests.',
  },
]

/**
 * A soft gray box: attached images, then the message, then a row with "+" (attach images, commands)
 * on the left and the model and a round send or stop button on the right. Typing "/" opens a command
 * menu above the box. Under it, a quiet line with the project and branch, or an error. A new chat
 * also gets the project switcher above and starters below.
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
  const fileRef = useRef<HTMLInputElement>(null)
  const isPhone = useMediaQuery('(max-width: 767px)')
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

  const query = slashQuery(draft)
  const slashOpen = query !== null && draft !== slashDismissed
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
    <div>
      <div className="relative">
        {slashOpen ? (
          <SlashMenu
            items={visibleSlash}
            activeIndex={activeSlash}
            query={query ?? ''}
            loading={commandsLoading}
            onHover={setSlashIndex}
            onChoose={(item) => void chooseCommand(item)}
          />
        ) : null}

        <div className="relative rounded-(--radius-composer) bg-shell p-[3px] shadow-(--shadow-composer) ring-1 ring-ink/6 transition-[box-shadow] duration-200 focus-within:ring-ink/14">
          {/* Top row: where this chat starts. A vessel only has rows inside it, never loose labels above it. */}
          {isNew ? (
            <div className="mb-1 px-1.5 pt-1">
              <ProjectContext />
            </div>
          ) : null}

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
            className="rounded-[calc(var(--radius-composer)-4px)] bg-card px-2 pt-2 pb-1.5 shadow-(--shadow-card)"
          >
            <DraftAttachments images={images} onRemove={removeImage} />

            <textarea
              ref={textareaRef}
              rows={2}
              value={draft}
              placeholder={isNew ? 'Ask, plan, or build something' : 'Send follow-up'}
              aria-label="Message"
              role="combobox"
              aria-expanded={slashOpen}
              aria-controls={slashOpen ? 'slash-menu' : undefined}
              aria-activedescendant={
                slashOpen && visibleSlash[activeSlash] ? `slash-${visibleSlash[activeSlash].id}` : undefined
              }
              aria-autocomplete="list"
              className="block min-h-[48px] w-full resize-none bg-transparent px-1.5 text-[15px] leading-[24px] outline-none placeholder:text-muted-foreground/80"
              onChange={(event) => {
                setDraft(event.target.value)
                setSlashIndex(0)
                if (error) setError(null)
              }}
              onKeyDown={onKeyDown}
              onPaste={onPaste}
            />

            <div data-focus-text className="mt-1 flex items-center gap-1.5">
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
                  <Plus className="size-3.5" strokeWidth={2} />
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
                    <Plus className="size-3.5" strokeWidth={2} />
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

              {showStop ? (
                <Button
                  type="button"
                  size="icon-xs"
                  disabled={stopping}
                  onClick={() => void onStop()}
                  aria-label="Stop the agent"
                  className="rounded-full disabled:opacity-40"
                >
                  <Square className="size-2.5 fill-current" strokeWidth={0} />
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="icon-xs"
                  disabled={!canSend}
                  aria-label="Send message"
                  className="rounded-full disabled:opacity-25"
                >
                  <ArrowUp className="size-3.5" strokeWidth={2.25} />
                </Button>
              )}
            </div>
          </form>
        </div>
      </div>

      {isPhone ? (
        <CommandSheet
          open={sheetOpen}
          onOpenChange={setSheetOpen}
          items={slashItems}
          loading={commandsLoading}
          attachDisabledReason={attachDisabledReason}
          onAttach={() => fileRef.current?.click()}
          onChoose={(item) => void chooseCommand(item)}
        />
      ) : null}

      {isNew ? (
        <>
          {notice ? <Notice text={notice} /> : null}
          <div className="flex flex-wrap gap-2 px-0.5 pt-2.5">
            {SUGGESTIONS.map(({ label, icon: Icon, prompt }) => (
              <Button
                key={label}
                type="button"
                variant="outline"
                size="sm"
                onClick={() => applySuggestion(prompt)}
                className="h-7 gap-1.5 rounded-(--radius-control) border-border bg-transparent px-3 text-[13px] font-normal text-foreground/75 shadow-none hover:border-border-strong hover:bg-card hover:text-foreground"
              >
                <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                {label}
              </Button>
            ))}
          </div>
        </>
      ) : (
        <div className="flex h-8 items-center gap-3 px-2 text-[13px] text-muted-foreground">
          {project ? (
            <span className="flex min-w-0 items-center gap-2" title={project.workspacePath}>
              <span className="flex min-w-0 items-center">
                <span className="truncate">{project.name}</span>
                {project.branch ? <BranchLabel branch={project.branch} /> : null}
              </span>
              <TerminalChip
                project={project}
                onOpenPanel={() => window.dispatchEvent(new Event('agent-desk:open-side-panel'))}
              />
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

const plusClass =
  'rounded-full bg-secondary text-foreground/65 hover:bg-surface-active hover:text-foreground aria-expanded:bg-surface-active aria-expanded:text-foreground'

function Notice({ text }: { text: string }) {
  return (
    <p role="alert" className="px-3 pt-2 text-[12px] text-destructive">
      {text}
    </p>
  )
}
