import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { useNotice } from '@/hooks/use-notice'
import { useNativeSessions } from './native-sessions'
import { useSessionStream } from '@/hooks/use-session-stream'
import { takePendingOpen } from '@/lib/push'
import { useTerminals } from './terminal-context'
import { readStored, writeStored } from '@/lib/storage'
import { usePrefs } from '@/state/prefs'
import { clampThinkingLevel, isThinkingLevel } from '@/lib/thinking'
import {
  appendToken,
  prependMessages,
  reconcileSnapshot,
  replaceProjection,
  upsertMessage,
  upsertSession,
} from '@/lib/transcript'
import type {
  ApprovalMode,
  ImageDraft,
  Message,
  ModelList,
  ModelOption,
  QueueDelivery,
  Session,
  ThinkingLevel,
  ToolDecision,
  Upload,
} from '@/types'
import { ChatContext, FirstMessageError, type ChatContextValue } from './chat-context'
import { composerDraftKey, useComposerDrafts } from './composer-draft-store'
import { useServerEvents } from './events-context'
import { useSideDrafts } from './side-chat'
import { useProjects } from './projects-store'
import { newChatRuntime, runtimeOf, useRuntimes } from './runtimes'
import { reportViewing } from '@/lib/push'

function clearDrafts(host: string | null, id: string) {
  const key = composerDraftKey(host, id)
  useComposerDrafts.getState().removeDraft(key)
  useSideDrafts.getState().edit(key, { text: '', quote: undefined })
}

const MODEL_KEY = 'agent-desk.model'
/** Codex's models are its own, so its last choice is kept apart. */
const CODEX_MODEL_KEY = 'agent-desk.model.codex'
const THINKING_KEY = 'agent-desk.thinking-level'
/** Per project: whether a new chat starts in a worktree of its own (docs/plan/lody-m2.md §4.1). */
const WORKTREE_KEY = 'agent-desk.worktree-default'
/** Per chat: the last background update this browser has seen. */
const SEEN_KEY = 'agent-desk.seen-wakes'
const NO_MESSAGES: Message[] = []

/** Messages and older-page cursor tagged with their chat, kept atomic so they never drift apart. */
type Transcript = { source?: Session; sessionId: string; messages: Message[]; nextCursor: string | null }

/** Owns the chat list, the active chat's transcript, and the selected model. */
export function ChatProvider({ children }: { children: ReactNode }) {
  const projects = useProjects((state) => state.projects)
  const newChatProject = useProjects((state) => state.newChatProject)
  const setNewChatProject = useProjects((state) => state.setNewChatProject)
  const addProject = useProjects((state) => state.addProject)
  const setProjects = useProjects((state) => state.setProjects)
  const refreshProjects = useProjects((state) => state.refresh)
  const [ownedSessions, setSessions] = useState<Session[]>([])
  const [sessionsLoaded, setSessionsLoaded] = useState(false)
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => takePendingOpen())
  const [openingSessionId, setOpeningSessionId] = useState<string | null>(null)
  const finishOpening = useCallback(() => setOpeningSessionId(null), [])
  const activeSessionIdRef = useRef<string | null>(activeSessionId)
  useEffect(() => {
    activeSessionIdRef.current = activeSessionId
  }, [activeSessionId])
  const [transcript, setTranscript] = useState<Transcript | null>(null)
  const [preparing, setPreparing] = useState<{ sessionId: string; tool: string } | null>(null)
  const [loadingOlderFor, setLoadingOlderFor] = useState<string | null>(null)
  const loadingOlderForRef = useRef<string | null>(null)
  const skipInitialHelloRef = useRef(false)
  const [allModels, setAllModels] = useState<ModelOption[]>([])
  const [allEnabled, setAllEnabled] = useState(true)
  const [defaultModel, setDefaultModel] = useState<string | null>(null)
  const [modelsLoaded, setModelsLoaded] = useState(false)
  const [storedModel, setStoredModel] = useState<string | null>(() => readStored(MODEL_KEY))
  const [codexModels, setCodexModels] = useState<ModelList | null>(null)
  const [codexError, setCodexError] = useState<string | null>(null)
  const [storedCodexModel, setStoredCodexModel] = useState<string | null>(() => readStored(CODEX_MODEL_KEY))
  const draftRuntime = useRuntimes(newChatRuntime)
  const [defaultThinkingLevel, setDefaultThinkingLevel] = useState<ThinkingLevel | null>(null)
  const [storedThinking, setStoredThinking] = useState<ThinkingLevel | null>(() => {
    const raw = readStored(THINKING_KEY)
    return isThinkingLevel(raw) ? raw : null
  })
  // The permissions a new chat starts with: Settings → General → Global Permissions (state/prefs.ts).
  const draftApprovalMode = usePrefs((state) => state.defaultApproval)
  const [worktreeDefaults, setWorktreeDefaults] = useState<Record<string, boolean>>(() => readWorktreeDefaults())
  // The branch a new worktree starts from, per project, when it is not the checked-out one. Not stored:
  // a branch may be gone by the next visit.
  const [worktreeBases, setWorktreeBases] = useState<Record<string, string>>({})
  const [seen, setSeen] = useState<Record<string, number>>(() => readSeen())
  const { notice, notify, dismiss: dismissNotice } = useNotice()
  const { hub, current } = useTerminals()
  const hostOnline = !hub || Boolean(current?.online)
  const currentHostId = current?.id ?? null

  // The store outlives this provider, which is one device's: drop the last device's workspaces before they paint.
  useLayoutEffect(() => useProjects.getState().clear(), [currentHostId])

  useEffect(() => {
    if (!hostOnline) {
      skipInitialHelloRef.current = false
      setSessionsLoaded(true)
      return
    }
    let cancelled = false
    // Mount already fetches projects, sessions, and models; suppress the redundant wave from the first SSE `hello`.
    skipInitialHelloRef.current = true
    setSessionsLoaded(false)
    Promise.all([api.listProjects(), api.listSessions()])
      .then(([projectList, sessionList]) => {
        if (cancelled) return
        setProjects(projectList)
        setSessions([...sessionList].sort((a, b) => b.updatedAt - a.updatedAt))
        // Drafts of chats deleted while this browser was away go now.
        useComposerDrafts.getState().prune(
          currentHostId,
          sessionList.map((item) => item.id),
        )
      })
      .catch((error: unknown) => {
        skipInitialHelloRef.current = false
        if (!cancelled) notify(errorMessage(error, 'Could not load your chats.'))
      })
      .finally(() => {
        if (!cancelled) setSessionsLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [currentHostId, hostOnline, notify, setProjects])

  const applyModels = useCallback((payload: ModelList) => {
    setAllModels(payload.models)
    setDefaultModel(payload.defaultModel)
    setDefaultThinkingLevel(payload.defaultThinkingLevel ?? null)
    setAllEnabled(payload.allEnabled)
  }, [])

  const refreshModels = useCallback(async () => {
    try {
      applyModels(await api.listModels())
    } finally {
      setModelsLoaded(true)
    }
  }, [applyModels])

  useEffect(() => {
    if (!hostOnline) return
    refreshModels().catch((error: unknown) => notify(errorMessage(error, 'Could not load the model list.')))
  }, [hostOnline, notify, refreshModels])

  useEffect(() => {
    if (hostOnline) void useRuntimes.getState().load()
  }, [currentHostId, hostOnline])

  const closeHidden = useCallback(
    (id: string) => setActiveSessionId((current) => (current === id ? null : current)),
    [],
  )
  const { native, external, viewed } = useNativeSessions(
    projects,
    hostOnline && sessionsLoaded,
    notify,
    closeHidden,
    activeSessionId,
  )
  const sessions = useMemo(
    () => (external.length ? [...ownedSessions, ...external].sort((a, b) => b.updatedAt - a.updatedAt) : ownedSessions),
    [ownedSessions, external],
  )
  const readingNative = activeSessionId?.startsWith('native_') ?? false
  const activeSession = sessions.find((session) => session.id === activeSessionId) ?? null
  const runtime = activeSession ? runtimeOf(activeSession) : draftRuntime
  const onCodex = runtime === 'codex' && !readingNative
  // Codex's list starts Codex on the host, so it is asked for only once a chat is on it.
  useEffect(() => {
    if (!hostOnline || !onCodex) return
    let cancelled = false
    api
      .listModels('codex')
      .then((list) => {
        if (cancelled) return
        setCodexModels(list)
        setCodexError(null)
      })
      .catch((error: unknown) => {
        if (!cancelled) setCodexError(errorMessage(error, 'Could not load Codex’s models.'))
      })
    return () => {
      cancelled = true
      setCodexModels(null)
    }
  }, [currentHostId, hostOnline, onCodex])

  const models = useMemo(
    () => (onCodex ? (codexModels?.models ?? []) : allModels).filter((item) => item.enabled),
    [allModels, codexModels, onCodex],
  )
  // A remembered model that is no longer offered falls back to the agent's default.
  const remembered = onCodex ? storedCodexModel : storedModel
  const fallback = onCodex ? codexModels?.defaultModel : defaultModel
  const model = models.some((item) => item.id === remembered) ? remembered : (fallback ?? models[0]?.id ?? null)
  // The level is remembered across models and clamped to what the selected one takes.
  const selectedModel = models.find((item) => item.id === model)
  const thinkingLevel = clampThinkingLevel(selectedModel, storedThinking ?? defaultThinkingLevel ?? 'medium')

  const updateMessages = useCallback((sessionId: string, update: (messages: Message[]) => Message[]) => {
    setTranscript((current) =>
      current?.sessionId === sessionId ? { ...current, messages: update(current.messages) } : current,
    )
  }, [])

  // Chats started or renamed on another device show up here too. A reconnect may have missed some.
  useServerEvents((event) => {
    if (event.type === 'session') {
      setSessions((list) => upsertSession(list, event.session))
      // The agent may have switched branches during the turn.
      if (event.session.status === 'settled') refreshProjects()
    }
    if (event.type === 'session-deleted') {
      setSessions((list) => list.filter((item) => item.id !== event.sessionId))
      setActiveSessionId((current) => (current === event.sessionId ? null : current))
      setTranscript((current) => (current?.sessionId === event.sessionId ? null : current))
      clearDrafts(currentHostId, event.sessionId)
    }
    if (event.type === 'projects' && hostOnline) refreshProjects()
    if (event.type === 'models' && hostOnline) refreshModels().catch(() => {})
    if (event.type === 'hello' && hostOnline) {
      if (skipInitialHelloRef.current) {
        skipInitialHelloRef.current = false
        return
      }
      refreshProjects()
      refreshModels().catch(() => {})
      api
        .listSessions()
        .then((list) => {
          setSessions([...list].sort((a, b) => b.updatedAt - a.updatedAt))
          useComposerDrafts.getState().prune(
            currentHostId,
            list.map((item) => item.id),
          )
        })
        .catch(() => {})
    }
  })

  // A native thread has neither an AgentOne event stream nor a durable transcript here.
  // Drop the previous snapshot on account change, hiding, or losing access to the host.
  const visibleNative = activeSession?.external && viewed ? activeSession : null
  const [readError, setReadError] = useState<Session | null>(null)
  useEffect(() => {
    if (!visibleNative) return
    let cancelled = false
    const id = visibleNative.id
    void api
      .listSessionMessages(id, { limit: api.HISTORY_PAGE_LIMIT, view: 'summary' })
      .then((page) => {
        if (!cancelled) {
          setReadError(null)
          setTranscript({
            sessionId: id,
            source: visibleNative,
            messages: page.messages,
            nextCursor: page.page?.nextCursor ?? null,
          })
        }
      })
      .catch(() => {
        if (!cancelled) setReadError(visibleNative)
      })
    return () => {
      cancelled = true
      setTranscript((current) => (current?.source === visibleNative ? null : current))
      setReadError((current) => (current === visibleNative ? null : current))
    }
  }, [visibleNative])

  useSessionStream(readingNative ? null : activeSessionId, {
    onSnapshot: (sessionId, session, snapshot, page) => {
      setSessions((list) => upsertSession(list, session))
      setTranscript((current) =>
        current?.sessionId === sessionId
          ? { sessionId, ...reconcileSnapshot(current.messages, current.nextCursor, snapshot, page) }
          : { sessionId, messages: snapshot, nextCursor: page?.nextCursor ?? null },
      )
    },
    onMessage: (sessionId, message) => updateMessages(sessionId, (list) => upsertMessage(list, message)),
    onRemoved: (sessionId, messageId) =>
      updateMessages(sessionId, (list) => list.filter((message) => message.id !== messageId)),
    onToken: (sessionId, messageId, delta) =>
      updateMessages(sessionId, (list) => appendToken(list, sessionId, messageId, delta)),
    onProjection: (sessionId, event) => {
      updateMessages(sessionId, (list) => replaceProjection(list, event))
      setPreparing(event.preparing ? { sessionId, tool: event.preparing } : null)
    },
    onSession: (session) => setSessions((list) => upsertSession(list, session)),
    onReady: () => setPreparing(null),
    onError: (error) => notify(errorMessage(error, 'Could not load this chat.')),
  })

  // Tell the service worker which chat this window shows, so only its notifications stay quiet, and
  // only while the window is in front (docs/plan/lody-m1.md, L2).
  useEffect(() => {
    reportViewing(activeSessionId)
    const announce = () => reportViewing(document.visibilityState === 'visible' ? activeSessionId : null)
    document.addEventListener('visibilitychange', announce)
    window.addEventListener('focus', announce)
    window.addEventListener('blur', announce)
    return () => {
      document.removeEventListener('visibilitychange', announce)
      window.removeEventListener('focus', announce)
      window.removeEventListener('blur', announce)
    }
  }, [activeSessionId])

  const hasOlder = transcript?.sessionId === activeSessionId && transcript.nextCursor !== null
  const loadingOlder = activeSessionId !== null && loadingOlderFor === activeSessionId
  const loadOlder = useCallback(async () => {
    const sessionId = activeSessionId
    const cursor = transcript?.sessionId === sessionId ? transcript.nextCursor : null
    if (!sessionId || !cursor || loadingOlderForRef.current === sessionId) return
    loadingOlderForRef.current = sessionId
    setLoadingOlderFor(sessionId)
    try {
      const page = await api.listSessionMessages(sessionId, {
        limit: api.HISTORY_PAGE_LIMIT,
        cursor,
        direction: 'before',
        view: 'summary',
      })
      setTranscript((current) =>
        current?.sessionId === sessionId && current.nextCursor === cursor
          ? {
              ...current,
              messages: prependMessages(current.messages, page.messages),
              nextCursor: page.page?.nextCursor ?? null,
            }
          : current,
      )
    } catch (error) {
      if (activeSessionIdRef.current === sessionId) {
        if (transcript?.source) setReadError(transcript.source)
        notify(errorMessage(error, 'Could not load earlier messages.'))
      }
    } finally {
      if (loadingOlderForRef.current === sessionId) {
        loadingOlderForRef.current = null
        setLoadingOlderFor(null)
      }
    }
  }, [activeSessionId, notify, transcript])

  const expandMessage = useCallback(
    async (messageId: string) => {
      const sessionId = activeSessionId
      if (!sessionId) return
      try {
        const message = await api.getSessionMessage(sessionId, messageId)
        updateMessages(sessionId, (list) => {
          const previous = list.find((row) => row.id === messageId)
          if (!previous) return list
          return upsertMessage(list, {
            ...message,
            ...(previous.order ? { order: previous.order } : {}),
            body: 'full',
            truncated: false,
          })
        })
      } catch (error) {
        if (activeSessionIdRef.current === sessionId) {
          if (visibleNative) setReadError(visibleNative)
          notify(errorMessage(error, 'Could not load that message.'))
        }
      }
    },
    [activeSessionId, notify, updateMessages, visibleNative],
  )

  const setModel = useCallback(
    (next: string) => {
      const codex = next.startsWith('codex/') && onCodex
      if (codex) setStoredCodexModel(next)
      else setStoredModel(next)
      writeStored(codex ? CODEX_MODEL_KEY : MODEL_KEY, next)
    },
    [onCodex],
  )

  const setThinkingLevel = useCallback((next: ThinkingLevel) => {
    setStoredThinking(next)
    writeStored(THINKING_KEY, next)
  }, [])

  const startNewChat = useCallback(
    (projectId?: string) => {
      if (projectId) setNewChatProject(projectId)
      setActiveSessionId(null)
    },
    [setNewChatProject],
  )
  const openSession = useCallback((id: string) => setActiveSessionId(id), [])

  // Notification clicks on the already-active host arrive via custom event from TerminalProvider.
  useEffect(() => {
    const onOpen = (event: Event) => {
      const sessionId = (event as CustomEvent<string>).detail
      if (sessionId) setActiveSessionId(sessionId)
    }
    window.addEventListener('agent-desk:open-session', onOpen)
    return () => window.removeEventListener('agent-desk:open-session', onOpen)
  }, [])

  const renameSession = useCallback(async (id: string, title: string) => {
    const trimmed = title.trim()
    if (!trimmed) return
    const updated = await api.renameSession(id, trimmed)
    setSessions((list) => upsertSession(list, updated))
  }, [])

  const setSessionWake = useCallback(async (id: string, enabled: boolean) => {
    const updated = await api.setSessionWake(id, enabled)
    setSessions((list) => upsertSession(list, updated))
  }, [])

  const approvalMode: ApprovalMode = activeSession ? activeSession.approvalMode : draftApprovalMode

  const setApprovalMode = useCallback(
    async (mode: ApprovalMode) => {
      // Before the first message there is no chat yet: the choice is the default new chats start with.
      if (!activeSessionId) {
        usePrefs.getState().set('defaultApproval', mode)
        return
      }
      // A chat's own permissions are its own; the default only changes in Settings or on a new chat.
      const updated = await api.setSessionApprovalMode(activeSessionId, mode)
      setSessions((list) => upsertSession(list, updated))
    },
    [activeSessionId],
  )

  const newChatWorktree = Boolean(newChatProject && newChatProject.branch && worktreeDefaults[newChatProject.id])
  const newChatWorktreeBase = (newChatWorktree && newChatProject && worktreeBases[newChatProject.id]) || null
  const setNewChatWorktree = useCallback(
    (worktree: boolean, base?: string | null) => {
      if (!newChatProject) return
      const id = newChatProject.id
      setWorktreeDefaults((current) => {
        const next = { ...current, [id]: worktree }
        writeStored(WORKTREE_KEY, JSON.stringify(next))
        return next
      })
      setWorktreeBases((current) => {
        const { [id]: _previous, ...rest } = current
        return worktree && base && base !== newChatProject.branch ? { ...rest, [id]: base } : rest
      })
    },
    [newChatProject],
  )

  const deleteSession = useCallback(
    async (id: string) => {
      const { worktree } = await api.deleteSession(id)
      setSessions((list) => list.filter((item) => item.id !== id))
      setActiveSessionId((current) => (current === id ? null : current))
      setTranscript((current) => (current?.sessionId === id ? null : current))
      clearDrafts(currentHostId, id)
      // The folder went with the chat; the work did not.
      if (worktree) notify(`Worktree removed. The chat’s work is on the branch ${worktree.branch}.`)
    },
    [currentHostId, notify],
  )

  const restoreWorktree = useCallback(async () => {
    if (!activeSessionId) return
    const session = await api.restoreWorktree(activeSessionId)
    setSessions((list) => upsertSession(list, session))
  }, [activeSessionId])

  const sendMessage = useCallback(
    async (content: string, images: ImageDraft[] = [], delivery?: QueueDelivery, files: Upload[] = []) => {
      if (activeSessionId?.startsWith('native_')) throw new Error('Codex history is read-only.')
      if (!model) {
        throw new Error(
          onCodex
            ? (codexError ?? 'Codex’s models are still loading.')
            : 'No model is available. Add an API key in Settings → Models.',
        )
      }
      let sessionId = activeSessionId
      let created = false
      if (!sessionId) {
        const projectId = newChatProject?.id
        if (!projectId) throw new Error('Add a project folder first.')
        const session = await api.createSession(projectId, draftApprovalMode, {
          worktree: newChatWorktree,
          base: newChatWorktreeBase,
          runtime,
        })
        sessionId = session.id
        created = true
        setSessions((list) => upsertSession(list, session))
        setTranscript({ sessionId, messages: [], nextCursor: null })
        setActiveSessionId(sessionId)
        setOpeningSessionId(sessionId)
      }

      let sent: Awaited<ReturnType<typeof api.sendMessage>>
      try {
        sent = await api.sendMessage(
          sessionId,
          content,
          model,
          images.map(({ upload, mimeType, data, name }) => (upload ? { upload: upload.id } : { mimeType, data, name })),
          selectedModel?.thinkingLevels ? thinkingLevel : undefined,
          delivery,
          files.map((file) => file.id),
        )
      } catch (error) {
        // The chat exists and is open now: say which, so the message goes back into its box.
        if (created) throw new FirstMessageError(errorMessage(error, 'Could not send your message.'), sessionId)
        throw error
      }
      const { session, userMessage } = sent
      setSessions((list) => upsertSession(list, session))
      updateMessages(sessionId, (list) => upsertMessage(list, userMessage))
    },
    [
      activeSessionId,
      draftApprovalMode,
      model,
      newChatProject,
      newChatWorktree,
      newChatWorktreeBase,
      onCodex,
      codexError,
      runtime,
      selectedModel,
      thinkingLevel,
      updateMessages,
    ],
  )

  const decideToolCall = useCallback(
    async (toolId: string, decision: ToolDecision) => {
      const sessionId = activeSessionId
      if (!sessionId) return
      const previous =
        transcript?.sessionId === sessionId ? transcript.messages.find((item) => item.id === toolId) : undefined

      updateMessages(sessionId, (list) =>
        list.map((item) =>
          item.id === toolId
            ? decision === 'approve'
              ? { ...item, toolStatus: 'running', status: 'streaming' }
              : { ...item, toolStatus: 'denied', status: 'complete' }
            : item,
        ),
      )
      try {
        await api.decideToolCall(toolId, decision)
      } catch (error) {
        if (previous) updateMessages(sessionId, (list) => upsertMessage(list, previous))
        notify(errorMessage(error, 'Could not record that decision.'))
      }
    },
    [activeSessionId, notify, transcript, updateMessages],
  )

  const stop = useCallback(async () => {
    if (!activeSessionId) return []
    try {
      const result = await api.stopSession(activeSessionId)
      return result.returned ?? []
    } catch (error) {
      notify(errorMessage(error, 'Could not stop the agent.'))
      return []
    }
  }, [activeSessionId, notify])

  const withdrawQueued = useCallback(
    async (messageId: string) => {
      if (!activeSessionId) return ''
      const { text, pictures, files } = await api.withdrawQueuedMessage(activeSessionId, messageId)
      // Deleted, not put back in the box: its uploads would only wait for the hourly cleanup.
      for (const file of [...(pictures ?? []), ...(files ?? [])]) void api.discardUpload(file.id).catch(() => {})
      return text
    },
    [activeSessionId],
  )

  const sendQueuedNow = useCallback(
    async (messageId: string) => {
      const sessionId = activeSessionId
      if (!sessionId) return
      const { message } = await api.sendQueuedNow(sessionId, messageId)
      updateMessages(sessionId, (list) => upsertMessage(list, message))
    },
    [activeSessionId, updateMessages],
  )

  const compact = useCallback(async () => {
    if (!activeSessionId) throw new Error('Start the chat first.')
    if (!model) throw new Error('No model is available. Add an API key in Settings → Models.')
    const session = await api.compactSession(activeSessionId, model)
    setSessions((list) => upsertSession(list, session))
  }, [activeSessionId, model])

  const forkChat = useCallback(
    async (messageId?: string) => {
      if (!activeSessionId) throw new Error('Start the chat first.')
      const session = await api.forkSession(activeSessionId, messageId)
      setSessions((list) => upsertSession(list, session))
      setActiveSessionId(session.id)
    },
    [activeSessionId],
  )

  const isActiveTranscript =
    activeSessionId !== null &&
    transcript?.sessionId === activeSessionId &&
    (!readingNative || transcript.source === visibleNative)
  const messages = isActiveTranscript ? transcript.messages : NO_MESSAGES
  const messagesLoaded = activeSessionId === null || isActiveTranscript
  const pendingToolCall = messages.find((item) => item.role === 'tool' && item.toolStatus === 'pending') ?? null
  const isStreaming = messages.some((item) => item.role === 'assistant' && item.status === 'streaming')
  const isWorking = activeSession?.status === 'working' || isStreaming || pendingToolCall !== null
  const preparingTool = isWorking && preparing?.sessionId === activeSessionId ? preparing.tool : null

  // Having the chat open is reading it, including updates that arrive while it is open.
  const activeWake = activeSession?.lastWakeAt ?? null
  useEffect(() => {
    if (!activeSessionId || activeWake === null) return
    setSeen((current) => {
      if ((current[activeSessionId] ?? 0) >= activeWake) return current
      const next = { ...current, [activeSessionId]: activeWake }
      writeStored(SEEN_KEY, JSON.stringify(next))
      return next
    })
  }, [activeSessionId, activeWake])
  const unreadIds = useMemo(
    () =>
      new Set(
        sessions
          .filter(
            (session) =>
              session.id !== activeSessionId &&
              session.lastWakeAt !== null &&
              session.lastWakeAt > (seen[session.id] ?? 0),
          )
          .map((session) => session.id),
      ),
    [activeSessionId, seen, sessions],
  )

  const value = useMemo<ChatContextValue>(
    () => ({
      projects,
      newChatProject,
      setNewChatProject,
      addProject,
      sessions,
      sessionsLoaded,
      native,
      nativeReadError: Boolean(visibleNative && readError === visibleNative),
      activeSessionId,
      openingSessionId,
      finishOpening,
      activeSession,
      messages,
      messagesLoaded,
      hasOlder,
      loadingOlder,
      loadOlder,
      expandMessage,
      pendingToolCall,
      isStreaming,
      isWorking,
      preparingTool,
      unreadIds,
      models,
      allModels,
      defaultModel,
      allEnabled,
      modelsLoaded,
      runtime,
      modelsError: onCodex ? codexError : null,
      refreshModels,
      model,
      setModel,
      thinkingLevel,
      setThinkingLevel,
      approvalMode,
      setApprovalMode,
      startNewChat,
      openSession,
      renameSession,
      deleteSession,
      setSessionWake,
      newChatWorktree,
      newChatWorktreeBase,
      setNewChatWorktree,
      restoreWorktree,
      sendMessage,
      decideToolCall,
      stop,
      withdrawQueued,
      sendQueuedNow,
      compact,
      forkChat,
      notice,
      dismissNotice,
      notify,
    }),
    [
      native,
      visibleNative,
      readError,
      projects,
      newChatProject,
      setNewChatProject,
      addProject,
      sessions,
      sessionsLoaded,
      activeSessionId,
      openingSessionId,
      finishOpening,
      activeSession,
      messages,
      messagesLoaded,
      hasOlder,
      loadingOlder,
      loadOlder,
      expandMessage,
      pendingToolCall,
      isStreaming,
      isWorking,
      preparingTool,
      unreadIds,
      models,
      allModels,
      defaultModel,
      allEnabled,
      modelsLoaded,
      runtime,
      onCodex,
      codexError,
      refreshModels,
      model,
      setModel,
      thinkingLevel,
      setThinkingLevel,
      approvalMode,
      setApprovalMode,
      startNewChat,
      openSession,
      renameSession,
      deleteSession,
      setSessionWake,
      newChatWorktree,
      newChatWorktreeBase,
      setNewChatWorktree,
      restoreWorktree,
      sendMessage,
      decideToolCall,
      stop,
      withdrawQueued,
      sendQueuedNow,
      compact,
      forkChat,
      notice,
      dismissNotice,
      notify,
    ],
  )

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>
}

function readSeen(): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(readStored(SEEN_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, number>) : {}
  } catch {
    return {}
  }
}

function readWorktreeDefaults(): Record<string, boolean> {
  try {
    const parsed = JSON.parse(readStored(WORKTREE_KEY) ?? '{}') as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed).filter(([, value]) => typeof value === 'boolean')) as Record<
      string,
      boolean
    >
  } catch {
    return {}
  }
}
