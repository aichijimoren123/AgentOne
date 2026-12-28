import {
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FocusEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react'
import { flushSync } from 'react-dom'
import {
  Cpu,
  FileText,
  FoldVertical,
  ImagePlus,
  Paperclip,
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
import { clearMessagePinKeyboard, markMessagePinFromKeyboard } from '@/components/ui/pin-scroll'
import { useAutosizeTextarea } from '@/hooks/use-autosize-textarea'
import { useKeyboardDismissed, useKeyboardInset } from '@/hooks/use-keyboard-inset'
import { useMediaQuery } from '@/hooks/use-media-query'
import { isComposerImage, MAX_FILES } from '@/lib/attachments'
import { finishImage, startImage } from '@/lib/images'
import { cn } from '@/lib/utils'
import { FirstMessageError, useChat } from '@/state/chat-context'
import { composerDraftKey, EMPTY_IMAGE_DRAFTS, useComposerDrafts } from '@/state/composer-draft-store'
import { usePrefs } from '@/state/prefs'
import { TerminalContext } from '@/state/terminal-context'
import * as api from '@/api/endpoints'
import { navigate } from '@/hooks/use-hash-route'
import type { ApprovalMode, ImageDraft, McpServer, QueueDelivery } from '@/types'
import { DraftFiles } from '@/components/chat/FileAttachments'
import { DraftAttachments } from '@/components/chat/ImageAttachments'
import { PlusLarge } from '@/components/common/icons'
import { ApprovalModePicker } from './ApprovalModePicker'
import { SendStopButton } from './SendStopButton'
import { approvalModeTitle } from './approval-modes'
import { ContextSheet, type ContextPage, type ContextSkill } from './ContextSheet'
import { enterSends, midTurnDelivery, TOUCH_KEYBOARD_QUERY } from './composer-keys'
import { ModelPicker } from './ModelPicker'
import { PHONE_MESSAGE_CLASS, phoneMessageA11y } from './phone-composer'
import { PhoneComposerSurface, PhonePlusButton } from './PhoneComposerSurface'
import { ComposerContext, ProjectLabel } from './ComposerContext'
import { ContextMeter } from './ContextMeter'
import { draftOfUpload, useFileDrafts } from './file-drafts'
import { QueuedButton, QueueSheet } from './QueuedMessages'
import { WorktreeLabel, WorktreeMissing } from './WorktreeChoice'
import { BranchLabel, ProjectContext } from './ProjectPicker'
import { SlashMenu } from './SlashMenu'
import { appsPathForServer, appsSubpathForServer } from '@/components/settings/apps-data'
import { filterSlashItems, slashQuery, useContextUsage, usePiCommands, type SlashItem } from './slash-commands'

const MAX_IMAGES = 6
/** A finger that moved further than this was dragging, not tapping. */
const TAP_SLOP_PX = 10

/** The list pages' New Chat page, as its composer sees it (`PhoneNewChat`). */
type NewChatPage = {
  open: boolean
  onOpen: () => void
  /** Called in the tap that opened the page: focuses the message when the page is ready for the keyboard. */
  focusMessage: (field: HTMLTextAreaElement | null) => void
}

/**
 * Desktop: a white card with a tinted tab tucked behind its top edge. The tab holds the project and branch
 * (switchable before the first message, read-only after) with any notice at its right; the card holds attached
 * images, the message, and a row with "+" (attach images, commands) and permissions on the left and the model
 * and a round button on the right that turns from send into stop. It sits at the bottom of the vessel in a new
 * chat and a thread alike, so typing "/" opens the command menu above it.
 *
 * Phones: `newChatPage` is the list pages' composer (`PhoneNewChat`). There it rests as one row until a tap opens
 * the New Chat page around it, and only that page closes it again, draft or not (`shown` while it is leaving).
 */
export function Composer({ newChatPage }: { newChatPage?: NewChatPage }) {
  const {
    activeSessionId,
    activeSession,
    projects,
    newChatProject,
    isWorking,
    pendingToolCall,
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
    withdrawQueued,
    sendQueuedNow,
    restoreWorktree,
    compact,
    startNewChat,
    notify,
  } = useChat()
  const terminalId = useContext(TerminalContext)?.current?.id ?? null
  const draftKey = composerDraftKey(terminalId, activeSessionId)
  const draft = useComposerDrafts((state) => state.texts[draftKey] ?? '')
  const images = useComposerDrafts((state) => state.images[draftKey] ?? EMPTY_IMAGE_DRAFTS)
  const setDraft = useCallback(
    (next: string | ((current: string) => string)) => {
      useComposerDrafts.getState().setText(draftKey, next)
    },
    [draftKey],
  )
  const setImages = useCallback(
    (update: (current: ImageDraft[]) => ImageDraft[]) => {
      useComposerDrafts.getState().setImages(draftKey, update)
    },
    [draftKey],
  )
  const [sendingKeys, setSendingKeys] = useState<Record<string, boolean>>({})
  const sending = Boolean(sendingKeys[draftKey])
  const setSendingFor = useCallback((key: string, value: boolean) => {
    setSendingKeys((current) => {
      if (Boolean(current[key]) === value) return current
      if (!value) {
        const { [key]: _removed, ...rest } = current
        return rest
      }
      return { ...current, [key]: true }
    })
  }, [])
  /** The chat whose Stop is in flight; switching chats does not carry its spinner along. */
  const [stoppingKey, setStoppingKey] = useState<string | null>(null)
  const stopping = stoppingKey === draftKey
  const [errors, setErrors] = useState<Record<string, string | null>>({})
  const error = errors[draftKey] ?? null
  const setErrorFor = useCallback((key: string, message: string | null) => {
    setErrors((current) => {
      if ((current[key] ?? null) === message) return current
      if (message === null) {
        const { [key]: _removed, ...rest } = current
        return rest
      }
      return { ...current, [key]: message }
    })
  }, [])
  const setError = useCallback((message: string | null) => setErrorFor(draftKey, message), [draftKey, setErrorFor])
  // Any other file: uploaded as soon as it is picked, read by the agent from the chat's folder.
  const fileDrafts = useFileDrafts(draftKey, setErrorFor)
  /** The draft the user closed the slash menu on with Escape; it stays closed until the text changes. */
  const [slashDismissed, setSlashDismissed] = useState<{ key: string; text: string } | null>(null)
  const [slashIndex, setSlashIndex] = useState(0)
  /** The "+" sheet: which page to open on. Kept mounted so Base UI Drawer animates on open and close. */
  const [sheet, setSheet] = useState<{ open: boolean; page: ContextPage }>({
    open: false,
    page: 'root',
  })
  const openSheet = useCallback((page: ContextPage = 'root') => {
    setSheet({ open: true, page })
  }, [])
  const setSheetOpen = useCallback((open: boolean) => {
    setSheet((current) => ({ ...current, open }))
  }, [])
  /** Which chat the Queue sheet was opened in; switching chats closes it without an effect. */
  const [queueOpenFor, setQueueOpenFor] = useState<string | null>(null)
  const queueOpen = queueOpenFor !== null && queueOpenFor === activeSessionId
  const [modelOpen, setModelOpen] = useState(false)
  const [approvalOpenIn, setApprovalOpenIn] = useState<object | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const lastCaretKeyRef = useRef<string | null>(null)
  const submitKind = useRef<'keyboard' | 'pointer'>('pointer')
  const fileRef = useRef<HTMLInputElement>(null)
  // State, not a ref: the slash menu's items hold the picker, and they are built during render.
  const [anyFileInputNode, setAnyFileInputNode] = useState<HTMLInputElement | null>(null)
  const isPhone = useMediaQuery('(max-width: 767px)')
  /**
   * The permissions menu remembers the layout token it was opened in: a breakpoint flip mints a new token,
   * so the menu closes and does not reopen when the width comes back.
   */
  const layoutToken = useMemo(() => ({ phone: isPhone }), [isPhone])
  const approvalOpen = approvalOpenIn !== null && approvalOpenIn === layoutToken
  const sendKey = usePrefs((state) => state.sendKey)
  const midTurn = usePrefs((state) => state.midTurn)
  const touchKeyboard = useMediaQuery(TOUCH_KEYBOARD_QUERY)
  const finePointer = useMediaQuery('(pointer: fine)')
  useAutosizeTextarea(textareaRef, draft)
  // Put the caret at the end when switching back to a chat that already has a cached draft.
  useLayoutEffect(() => {
    if (lastCaretKeyRef.current === draftKey) return
    lastCaretKeyRef.current = draftKey
    if (isPhone || !finePointer) return
    const node = textareaRef.current
    if (!node || !node.value) return
    node.setSelectionRange(node.value.length, node.value.length)
  }, [draftKey, finePointer, isPhone])

  const isNew = activeSessionId === null
  const selected = models.find((item) => item.id === model)
  const canAttach = Boolean(selected?.images)

  // A working chat takes a message: it joins the turn (docs/plan/lody-m1.md, L1). A tool waiting for
  // approval does not: answering that cancels a command the user may still want.
  const approvalWaiting = pendingToolCall !== null
  const busy = sending || (isWorking && approvalWaiting)
  const noModels = modelsLoaded && models.length === 0
  const ready = images.filter((image) => image.state === 'done')
  const preparing = images.some((image) => image.state === 'processing') || fileDrafts.uploading
  const hasContent = draft.trim().length > 0 || ready.length > 0 || fileDrafts.ready.length > 0
  const hasAttachments = images.length > 0 || fileDrafts.files.length > 0
  // One button, two jobs: with something to send it sends, otherwise (while working) it stops.
  const showStop = isWorking && activeSessionId !== null && !hasContent
  // A chat whose worktree folder is gone has nowhere to work until it is restored.
  const worktreeGone = Boolean(activeSession?.worktree?.missing)
  const canSend = hasContent && !busy && !preparing && model !== null && !worktreeGone
  const project = isNew ? null : projects.find((item) => item.id === activeSession?.projectId)
  const notice =
    error ??
    (noModels
      ? 'No models yet. Add an API key in Settings → Models.'
      : approvalWaiting
        ? 'Answer the approval above first.'
        : null)
  const attachDisabledReason = !canAttach
    ? `${selected?.name ?? 'This model'} cannot read images`
    : images.length >= MAX_IMAGES
      ? `Attach at most ${MAX_IMAGES} images`
      : null

  // Phones: a pill that opens in place (DESIGN.md → Phone → Chat). It stays open while there is anything to
  // send, an error to read, or a new chat to place; otherwise it closes when focus has really left.
  const [phoneOpen, setPhoneOpen] = useState(false)
  const formRef = useRef<HTMLFormElement | null>(null)
  const pressingInside = useRef(false)
  const settleTimer = useRef<number | null>(null)
  const phoneExpanded = newChatPage
    ? newChatPage.open
    : isNew || phoneOpen || hasContent || hasAttachments || error !== null
  // The page closed under an open picker (the system Back): the picker goes with it.
  if (newChatPage && !newChatPage.open && modelOpen) setModelOpen(false)
  const keyboardInset = useKeyboardInset(isPhone && phoneExpanded)
  // With the keyboard up, iOS drags the whole page by a field that has nothing to scroll. Only a long draft pans.
  useLayoutEffect(() => {
    const node = textareaRef.current
    if (!isPhone || !node) return
    node.style.touchAction = node.scrollHeight > node.clientHeight ? 'pan-y pinch-zoom' : 'pinch-zoom'
  }, [draft, isPhone, phoneExpanded])

  const query = slashQuery(draft)
  const slashOpen = query !== null && !(slashDismissed?.key === draftKey && slashDismissed.text === draft)
  const [slashShown, setSlashShown] = useState(false)
  if (slashOpen && !slashShown) setSlashShown(true)
  const catalogOpen = slashOpen || sheet.open
  const projectId = activeSession?.projectId ?? newChatProject?.id ?? null
  const { commands: piCommands, loading: commandsLoading } = usePiCommands(projectId, catalogOpen)
  // The "+" sheet's Skills page: every skill pi would expand for this project.
  const contextSkills = useMemo<ContextSkill[]>(
    () =>
      piCommands
        .filter((command) => command.kind === 'skill')
        .map((command) => ({
          name: command.name.slice('skill:'.length),
          description: command.description,
          scope: command.scope,
        })),
    [piCommands],
  )
  const loadMcpServers = useCallback(
    async () => (projectId ? (await api.listMcpServers(projectId)).servers : []),
    [projectId],
  )
  const setMcpServerEnabled = useCallback(
    async (server: McpServer, enabled: boolean) => {
      if (!projectId) return []
      return (await api.setMcpServerEnabled(projectId, server.name, server.scope, enabled)).servers
    },
    [projectId],
  )
  const hasContext = isNew || Boolean(project) || notice !== null

  // Fresh numbers when a chat or model is picked, when a turn starts or ends, and when someone looks.
  const [usageLook, setUsageLook] = useState(0)
  const usage = useContextUsage(activeSessionId, model, `${isWorking}:${catalogOpen}:${usageLook}`)
  const runCompact = useCallback(async () => {
    const targetKey = draftKey
    setErrorFor(targetKey, null)
    try {
      await compact()
    } catch (reason) {
      setErrorFor(targetKey, errorMessage(reason, 'Could not compact this chat.'))
    }
  }, [compact, draftKey, setErrorFor])
  const contextMeter =
    !isNew && usage ? (
      <ContextMeter
        usage={usage}
        modelName={usage.model && usage.model !== model ? null : (selected?.name ?? null)}
        compactDisabledReason={isWorking ? 'Wait for the agent to finish' : null}
        onCompact={() => void runCompact()}
        onOpen={() => setUsageLook((count) => count + 1)}
        phone={isPhone}
      />
    ) : null

  /** Opens the system file picker; a stable function, so the slash menu can hold it. */
  const pickImages = useCallback(() => fileRef.current?.click(), [])
  /** The picker for any file (docs/plan/file-attachments.md §6). */
  const pickFiles = useCallback(() => anyFileInputNode?.click(), [anyFileInputNode])
  const filesDisabledReason = fileDrafts.files.length >= MAX_FILES ? `Attach at most ${MAX_FILES} files` : null

  // Stable, so the slash menu's items (which offer Stop) are not rebuilt on every render.
  const restoreFiles = fileDrafts.restore
  const onStop = useCallback(async () => {
    const targetKey = draftKey
    setStoppingKey(targetKey)
    try {
      // Whatever never went comes back into the box, after any draft already there.
      const returned = await stop()
      const text = returned.map((item) => item.text).join('\n\n')
      const pictures = returned.reduce((sum, item) => sum + item.images, 0)
      if (text) {
        useComposerDrafts.getState().setText(targetKey, (current) => (current.trim() ? `${current}\n\n${text}` : text))
      }
      // Files come back as drafts, already uploaded, ready to send again.
      restoreFiles(
        returned.flatMap((item) => (item.files ?? []).map(draftOfUpload)),
        targetKey,
      )
      if (pictures) setErrorFor(targetKey, `${pictures} ${pictures === 1 ? 'image was' : 'images were'} not sent.`)
    } finally {
      setStoppingKey((current) => (current === targetKey ? null : current))
    }
  }, [draftKey, stop, restoreFiles, setErrorFor])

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
        action: { type: 'run', run: () => setModelOpen(true) },
      },
      {
        id: 'permissions',
        trigger: 'permissions',
        label: 'Permissions',
        description: `How actions are approved (now ${approvalModeTitle(approvalMode)})`,
        icon: Shield,
        group: 'Commands',
        action: {
          type: 'run',
          run: () => (isPhone ? openSheet('permissions') : setApprovalOpenIn(layoutToken)),
        },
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
        action: { type: 'run', run: pickImages },
      },
      {
        id: 'files',
        trigger: 'files',
        label: 'Attach files',
        description: 'Add documents, PDFs, web pages, or any other file',
        icon: Paperclip,
        group: 'Commands',
        disabledReason: filesDisabledReason,
        action: { type: 'run', run: pickFiles },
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
        action: { type: 'run', run: () => void onStop() },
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
    isPhone,
    isWorking,
    layoutToken,
    models.length,
    openSheet,
    piCommands,
    projectId,
    selected,
    startNewChat,
    onStop,
    pickImages,
    pickFiles,
    filesDisabledReason,
    usage,
  ])
  const visibleSlash = useMemo(
    () => (slashOpen ? filterSlashItems(slashItems, query ?? '') : []),
    [slashItems, slashOpen, query],
  )
  const activeSlash = Math.min(slashIndex, Math.max(visibleSlash.length - 1, 0))

  /**
   * Pictures the model can see go in as images; everything else (and pictures for a model that reads none) goes
   * as files the agent opens from the chat's folder.
   */
  async function addFiles(files: Iterable<File>) {
    const targetKey = draftKey
    const all = [...files]
    const list = canAttach ? all.filter(isComposerImage) : []
    const others = all.filter((file) => !list.includes(file))
    if (others.length) {
      setErrorFor(targetKey, null)
      fileDrafts.add(others, targetKey)
    }
    if (list.length === 0) return
    setErrorFor(targetKey, null)
    const store = useComposerDrafts.getState()
    const currentImages = store.images[targetKey] ?? EMPTY_IMAGE_DRAFTS
    const room = MAX_IMAGES - currentImages.length
    if (list.length > room) setErrorFor(targetKey, `Attach at most ${MAX_IMAGES} images.`)
    // Each image shows up right away as "Preparing…", then turns into its final card.
    const drafts = list.slice(0, Math.max(0, room)).map((file) => ({ file, draft: startImage(file) }))
    store.setImages(targetKey, (current) => [...current, ...drafts.map((item) => item.draft)])
    await Promise.all(
      drafts.map(async ({ file, draft: itemDraft }) => {
        const done = await finishImage(itemDraft, file)
        useComposerDrafts
          .getState()
          .setImages(targetKey, (current) => current.map((item) => (item.id === itemDraft.id ? done : item)))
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

  /** The round send button mid-turn: the Queued messages setting's usual delivery. Idle, it just sends. */
  function pointerDelivery(): QueueDelivery | undefined {
    if (!isWorking) return undefined
    return midTurn === 'steer' ? 'steer' : 'followUp'
  }

  async function submit(delivery?: QueueDelivery) {
    const keyboard = submitKind.current === 'keyboard'
    submitKind.current = 'pointer'
    const targetKey = draftKey
    const content = draft.trim()
    if (!hasContent || busy || preparing) return
    if (keyboard) markMessagePinFromKeyboard()
    else clearMessagePinKeyboard()
    const clearedImages = images
    const sentImages = ready
    const sentFiles = fileDrafts.files.filter((item) => item.state === 'done' && item.upload)
    const store = useComposerDrafts.getState()
    setSendingFor(targetKey, true)
    setErrorFor(targetKey, null)
    store.setText(targetKey, '')
    store.setImages(targetKey, () => [])
    fileDrafts.clear(targetKey)
    // The chat that opens starts with its composer shut and the keyboard away, whichever way New Chat was opened.
    if (isPhone && isNew) {
      textareaRef.current?.blur()
      setPhoneOpen(false)
    }
    try {
      const uploads = sentFiles.map((item) => item.upload!)
      if (uploads.length) await sendMessage(content, sentImages, delivery, uploads)
      else await sendMessage(content, sentImages, delivery)
      for (const image of clearedImages) URL.revokeObjectURL(image.preview)
    } catch (reason) {
      clearMessagePinKeyboard()
      // A new chat that was created before its first message failed is open now: the message goes back there.
      const restoreKey =
        reason instanceof FirstMessageError ? composerDraftKey(terminalId, reason.sessionId) : targetKey
      const latest = useComposerDrafts.getState()
      latest.setText(restoreKey, (current) => current || content)
      latest.setImages(restoreKey, (current) => (current.length ? current : sentImages))
      fileDrafts.restore(sentFiles, restoreKey)
      const message = errorMessage(reason, 'Could not send your message.')
      setErrorFor(restoreKey, message)
      // The New Chat page is gone by then, and this composer with it: the chat that opened has its own.
      if (newChatPage && reason instanceof FirstMessageError) notify(message)
    } finally {
      setSendingFor(targetKey, false)
    }
  }

  /** Takes one queued message back; its text returns to the box, after whatever is already there. */
  /** The Queue sheet's trash: the message is deleted, not put back in the box. */
  async function deleteQueued(messageId: string) {
    try {
      await withdrawQueued(messageId)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not delete that message.'))
    }
  }

  /** The Queue sheet's up arrow: it goes in once the running step's tools finish. */
  async function sendNow(messageId: string) {
    try {
      await sendQueuedNow(messageId)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not send that message now.'))
    }
  }

  const [restoring, setRestoring] = useState(false)
  const missingBar = activeSession?.worktree?.missing ? (
    <WorktreeMissing
      branch={activeSession.worktree.branch}
      restoring={restoring}
      onRestore={async () => {
        setRestoring(true)
        setError(null)
        try {
          await restoreWorktree()
        } catch (reason) {
          setError(errorMessage(reason, 'Could not restore the worktree.'))
        } finally {
          setRestoring(false)
        }
      }}
    />
  ) : null

  const queueButton = <QueuedButton messages={messages} onOpen={() => setQueueOpenFor(activeSessionId)} />
  const queueSheet = (
    <QueueSheet
      open={queueOpen}
      onOpenChange={(open) => setQueueOpenFor(open ? activeSessionId : null)}
      messages={messages}
      onSendNow={(id) => void sendNow(id)}
      onDelete={(id) => void deleteQueued(id)}
    />
  )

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
      node.focus({ preventScroll: true })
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
      openSheet()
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
        setSlashDismissed({ key: draftKey, text: draft })
        return
      }
    }
    const keys = {
      key: event.key,
      shiftKey: event.shiftKey,
      isComposing: event.nativeEvent.isComposing,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
    }
    if (enterSends(keys, touchKeyboard, sendKey)) {
      event.preventDefault()
      submitKind.current = 'keyboard'
      // Working: the Queued messages setting picks the usual delivery, and ⌘/Ctrl+Enter the other. Idle, both send.
      void submit(isWorking ? midTurnDelivery(keys, midTurn, sendKey) : undefined)
    }
  }

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = [...event.clipboardData.files]
    if (files.length === 0) return
    event.preventDefault()
    void addFiles(files)
  }

  const cancelSettle = useCallback(() => {
    if (settleTimer.current !== null) {
      window.clearTimeout(settleTimer.current)
      settleTimer.current = null
    }
  }, [])

  /**
   * Closes the phone pill once focus has left it for good. A tap on a control inside it blurs the message on
   * iOS before the click lands, so an active press inside keeps it open, and so does any open sheet
   * (the model, permissions, and + sheets render outside the card).
   */
  const settlePhone = useCallback(
    (delay = 120) => {
      cancelSettle()
      settleTimer.current = window.setTimeout(() => {
        settleTimer.current = null
        if (pressingInside.current) return
        if (document.querySelector('[role="dialog"]')) return
        if (formRef.current?.contains(document.activeElement)) return
        // A draft, an image, an error or a new chat keeps the card expanded on its own (`phoneExpanded`).
        setPhoneOpen(false)
      }, delay)
    },
    [cancelSettle],
  )

  const pageOwnsClosing = newChatPage !== undefined
  /**
   * React 19 ref callback for the phone form: subscribes to outside taps only while the card is open,
   * with automatic cleanup and zero `useEffect` state chains. On `newChatPage` the whole page owns closing
   * (Close / Back / Escape), so tapping outside the card must not dismiss it.
   */
  const attachPhoneForm = useCallback(
    (node: HTMLFormElement | null) => {
      formRef.current = node
      if (!node || !isPhone || !phoneOpen || pageOwnsClosing) return
      // A tap, not a press: the browser cancels the pointer once it scrolls, and scrolling the messages up from
      // under the card and the keyboard keeps both open. So does the arrow that jumps to the end.
      let pressed: { id: number; x: number; y: number } | null = null
      const onOutsidePointerDown = (event: PointerEvent) => {
        const target = event.target as Element
        const kept = node.contains(target) || target.closest?.('[data-slot="message-scroller-button"]')
        pressed =
          kept || document.querySelector('[role="dialog"]')
            ? null
            : { id: event.pointerId, x: event.clientX, y: event.clientY }
      }
      const onOutsidePointerUp = (event: PointerEvent) => {
        if (pressed?.id !== event.pointerId) return
        const moved = Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y)
        pressed = null
        if (moved > TAP_SLOP_PX) return
        textareaRef.current?.blur()
        settlePhone(0)
      }
      const onPointerCancel = () => {
        pressed = null
      }
      document.addEventListener('pointerdown', onOutsidePointerDown, true)
      document.addEventListener('pointerup', onOutsidePointerUp, true)
      document.addEventListener('pointercancel', onPointerCancel, true)
      return () => {
        document.removeEventListener('pointerdown', onOutsidePointerDown, true)
        document.removeEventListener('pointerup', onOutsidePointerUp, true)
        document.removeEventListener('pointercancel', onPointerCancel, true)
        cancelSettle()
      }
    },
    [cancelSettle, isPhone, pageOwnsClosing, phoneOpen, settlePhone],
  )

  // iOS puts the keyboard away without blurring the field (its own dismiss key, or dragging it down), so the
  // message kept focus after the keyboard was gone, and Back took two taps: one to leave the field, one to go
  // back. When the keyboard goes, so does focus: the card keeps a draft, and an empty one settles shut.
  useKeyboardDismissed(isPhone && phoneOpen, () => {
    if (document.activeElement === textareaRef.current) textareaRef.current?.blur()
  })

  function onPhonePointerDown() {
    pressingInside.current = true
    const release = () => {
      queueMicrotask(() => {
        pressingInside.current = false
      })
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
    }
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
  }

  function onPhoneBlur(event: FocusEvent<HTMLTextAreaElement>) {
    if (newChatPage) return
    const next = event.relatedTarget as Node | null
    if (next && formRef.current?.contains(next)) return
    settlePhone()
  }

  // Clicking the padding or the row's gaps should still focus the text.
  function onBoxClick(event: MouseEvent<HTMLFormElement>) {
    const target = event.target as HTMLElement
    if (target === event.currentTarget || target.dataset.focusText !== undefined) {
      textareaRef.current?.focus({ preventScroll: true })
    }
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
  const anyFileInput = (
    <input
      ref={setAnyFileInputNode}
      type="file"
      name="files"
      multiple
      hidden
      onChange={(event) => {
        if (event.target.files) void addFiles([...event.target.files])
        event.target.value = ''
      }}
    />
  )

  const commandSheet = isPhone ? (
    <ContextSheet
      open={sheet.open}
      onOpenChange={setSheetOpen}
      initialPage={sheet.page}
      attachDisabledReason={attachDisabledReason}
      onAttach={() => fileRef.current?.click()}
      onAttachFiles={pickFiles}
      filesDisabledReason={filesDisabledReason}
      skills={contextSkills}
      skillsLoading={commandsLoading}
      onChooseSkill={(name) => {
        // pi only expands a skill at the start of the message, so it goes in front of the draft.
        const text = `/skill:${name} ${draft.trimStart()}`
        setDraft(text)
        focusText(text.length)
      }}
      loadMcpServers={loadMcpServers}
      setMcpServerEnabled={setMcpServerEnabled}
      // Your own servers sign in on their Apps page inside the sheet; a project's or a plugin's opens Plugins → MCPs.
      appsPageFor={appsSubpathForServer}
      onConnectMcp={(server) => navigate(appsPathForServer(server))}
      approvalMode={approvalMode}
      onApprovalModeChange={(mode) => void changeApprovalMode(mode)}
    />
  ) : null

  if (isPhone) {
    const placeholder = isNew ? 'Ask, plan, or build something' : 'Follow up…'
    return (
      <div
        data-keyboard-open={keyboardInset > 0 ? '' : undefined}
        style={keyboardInset ? { paddingBottom: keyboardInset } : undefined}
      >
        <div data-slot="composer" className="relative">
          {/* In a chat the messages run on under the composer; they fade out toward the bottom of the screen, so
              none show in the gap below the card. */}
          {isNew ? null : (
            <div
              aria-hidden="true"
              data-composer-fade=""
              className="pointer-events-none absolute -inset-x-3 top-0 -bottom-[max(0.75rem,env(safe-area-inset-bottom,0px))] bg-linear-to-t from-background from-25% to-transparent to-75%"
            />
          )}
          {slashShown ? (
            <SlashMenu
              open={slashOpen}
              side="top"
              items={visibleSlash}
              activeIndex={activeSlash}
              query={query ?? ''}
              loading={commandsLoading}
              onHover={setSlashIndex}
              onChoose={(item) => void chooseCommand(item)}
              onExited={() => setSlashShown(false)}
            />
          ) : null}
          {missingBar}
          {/* Sent while working, not delivered yet. The transcript leaves them out, so this is where they show. */}
          <div className="mb-2 flex empty:hidden">{queueButton}</div>
          {/* Where a new chat works: the project and its branch. The computer is in the page's top bar. */}
          {isNew && (newChatPage?.open ?? true) ? (
            <div
              inert={phoneExpanded ? undefined : true}
              className={cn(
                'grid transition-[grid-template-rows,opacity] ease-(--ease-continuity) motion-reduce:transition-opacity motion-reduce:delay-0 motion-reduce:duration-150',
                phoneExpanded
                  ? 'grid-rows-[1fr] opacity-100 delay-50 duration-(--composer-expand-ms,300ms)'
                  : 'grid-rows-[0fr] opacity-0 duration-180',
              )}
            >
              <div className="-mx-3 min-h-0 overflow-hidden">
                <div
                  data-slot="new-chat-place"
                  className="flex scrollbar-none items-center gap-2 overflow-x-auto px-3 pt-1 pb-3 [&>button]:h-9 [&>button]:border [&>button]:border-border [&>button]:bg-card [&>button]:px-3 [&>button]:text-subhead"
                >
                  <ProjectContext />
                </div>
              </div>
            </div>
          ) : null}
          <PhoneComposerSurface
            formRef={attachPhoneForm}
            // The dock (ChatView) measures the chat page's frame; a list page has none.
            data-slot={newChatPage ? undefined : 'composer-frame'}
            data-phone-composer=""
            data-phone-composer-card={newChatPage?.open ? '' : undefined}
            expanded={phoneExpanded}
            placeholder={newChatPage ? 'Plan, ask, build...' : placeholder}
            onOpen={() => {
              cancelSettle()
              flushSync(() => {
                setPhoneOpen(true)
                newChatPage?.onOpen()
              })
              if (newChatPage) newChatPage.focusMessage(textareaRef.current)
              else textareaRef.current?.focus({ preventScroll: true })
            }}
            // Only remember the press. Opening here would slide the model picker in under the finger before the
            // tap's click lands, so a tap on the empty end of the row opened the model sheet. The stand-in's
            // click (onOpen) and the message's focus open the card instead.
            onPointerDown={onPhonePointerDown}
            onClick={onBoxClick}
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              void submit(pointerDelivery())
            }}
            top={
              <>
                {notice ? (
                  <p role="alert" className="pb-1.5 text-footnote text-destructive">
                    {notice}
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
                {...phoneMessageA11y(phoneExpanded)}
                className={PHONE_MESSAGE_CLASS}
                onFocus={() => {
                  cancelSettle()
                  setPhoneOpen(true)
                }}
                onBlur={onPhoneBlur}
                onChange={(event) => {
                  setDraft(event.target.value)
                  setSlashIndex(0)
                  if (slashDismissed !== null) setSlashDismissed(null)
                  if (error) setError(null)
                }}
                onKeyDown={onKeyDown}
                onPaste={onPaste}
              />
            }
            plus={
              <PhonePlusButton
                label="Add photos, skills, and more"
                aria-haspopup="dialog"
                aria-expanded={sheet.open}
                onClick={() => {
                  // From the list's shut row the page opens first: its history entry goes under the sheet's.
                  if (newChatPage && !newChatPage.open) flushSync(newChatPage.onOpen)
                  openSheet()
                }}
              />
            }
            picker={
              <>
                {contextMeter}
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
              </>
            }
            sendButton={
              <SendStopButton
                showStop={showStop}
                canSend={canSend}
                stopping={stopping}
                onStop={() => void onStop()}
                className="size-8 rounded-full border-0"
              />
            }
          />
        </div>
        {fileInput}
        {anyFileInput}
        {commandSheet}
        {queueSheet}
      </div>
    )
  }

  return (
    <div>
      {/* The slash menu's anchor: the tab and the card, so the menu opening upward clears the tab. */}
      <div data-slot="composer" className="relative">
        {slashShown ? (
          <SlashMenu
            open={slashOpen}
            side="top"
            items={visibleSlash}
            activeIndex={activeSlash}
            query={query ?? ''}
            loading={commandsLoading}
            onHover={setSlashIndex}
            onChoose={(item) => void chooseCommand(item)}
            onExited={() => setSlashShown(false)}
          />
        ) : null}

        {missingBar}
        {/* Sent while working, not delivered yet: they wait here rather than in the transcript. */}
        <div className="mb-2 flex empty:hidden">{queueButton}</div>

        {/* One object: the tab tucked behind the card's top edge, and the card. The dock measures this frame. */}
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
        >
          {/* Where this chat runs, on a tab 12px in from the card's sides; notices at its right. The card covers
              its bottom 12px, so the two read as one object. A thread with no project and no notice has no tab. */}
          {hasContext ? (
            <div
              data-slot="composer-tab"
              className="mx-3 -mb-3 rounded-t-[14px] bg-composer-tab px-1 pt-0.5 pb-3 ring-1 ring-hairline-composer"
            >
              <ComposerContext notice={notice}>
                {isNew ? (
                  <ProjectContext />
                ) : project ? (
                  <>
                    <ProjectLabel name={project.name} path={project.workspacePath} />
                    {activeSession?.worktree ? (
                      <WorktreeLabel session={activeSession} />
                    ) : project.branch ? (
                      <BranchLabel branch={project.branch} />
                    ) : null}
                  </>
                ) : null}
              </ComposerContext>
            </div>
          ) : null}

          {/* The white card: attachments, the message, and the controls. */}
          <form
            onClick={onBoxClick}
            onSubmit={(event: FormEvent) => {
              event.preventDefault()
              void submit(pointerDelivery())
            }}
            // The card is only an edge: two blocks inside it own their own padding.
            className="smooth-surface z-1 rounded-(--radius-composer) shadow-(--shadow-composer) [--smooth-r:var(--radius-composer)] [--smooth-fill:var(--composer)] [--smooth-edge:var(--hairline-composer)] [--smooth-outset:1px] focus-within:[--smooth-edge:var(--border-strong)]"
          >
            {/* Block one, the text: 12px above and on the sides, 8px down to the controls. */}
            <div data-slot="composer-input-block" data-focus-text className="px-3 pt-3 mb-2">
              <DraftAttachments images={images} onRemove={removeImage} />
              <DraftFiles files={fileDrafts.files} onRemove={fileDrafts.remove} />

              <textarea
                // Remounted per chat, so switching puts the cursor here on fine pointers without an effect.
                key={activeSessionId ?? 'new'}
                autoFocus={finePointer}
                ref={textareaRef}
                rows={2}
                value={draft}
                placeholder={isNew ? 'Ask, plan, or build. Type / for commands' : 'Send follow-up'}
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
                // A new chat and a thread both rest at two 24px lines, so the card stays the same height when the
                // first message docks it. The field still grows with the draft up to 240px.
                className={cn(
                  'block field-sizing-content max-h-[240px] min-h-[48px]',
                  'w-full resize-none overflow-y-auto bg-transparent px-0 py-0 text-(length:--prose-size) leading-[1.6] outline-none placeholder:text-muted-foreground/80',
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

            {/* Block two, the controls: 12px from the card's sides and bottom, the same inset as the text. */}
            <div data-slot="composer-toolbar" data-focus-text className="flex items-center gap-1.5 px-3 pb-3">
              {fileInput}
              {anyFileInput}
              {isPhone ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="icon-xs"
                  aria-label="Attach images or run a command"
                  aria-haspopup="dialog"
                  aria-expanded={sheet.open}
                  onClick={() => openSheet()}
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
                          <span className="truncate text-[12px] text-muted-foreground">{attachDisabledReason}</span>
                        ) : null}
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={filesDisabledReason !== null}
                      onClick={pickFiles}
                      className="h-8 gap-2.5 px-2"
                    >
                      <Paperclip className="text-foreground/70" />
                      <span className="flex min-w-0 flex-col">
                        <span>Attach files</span>
                        {filesDisabledReason ? (
                          <span className="truncate text-[12px] text-muted-foreground">{filesDisabledReason}</span>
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
                open={approvalOpen}
                onOpenChange={(open) => setApprovalOpenIn(open ? layoutToken : null)}
              />

              <div data-focus-text className="min-w-0 flex-1" />

              {contextMeter}

              <ModelPicker
                models={models}
                value={model}
                onChange={setModel}
                thinkingLevel={thinkingLevel}
                onThinkingLevelChange={setThinkingLevel}
                open={modelOpen}
                onOpenChange={setModelOpen}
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
      {queueSheet}
    </div>
  )
}

const actionClass = 'size-8 rounded-full border-0 md:size-6'
const plusClass = cn(
  actionClass,
  'bg-secondary text-foreground/65 hover:bg-surface-active hover:text-foreground aria-expanded:bg-surface-active aria-expanded:text-foreground',
  // Dark: Secondary Fill is nearly the composer's own fill, so the circle takes the Control Fill wash instead.
  'dark:bg-control-fill dark:hover:bg-foreground/15 dark:aria-expanded:bg-foreground/15',
)
