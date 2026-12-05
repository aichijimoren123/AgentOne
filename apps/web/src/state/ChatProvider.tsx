import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { useNotice } from '@/hooks/use-notice'
import { useSessionStream } from '@/hooks/use-session-stream'
import { takePendingOpen } from '@/lib/push'
import { useTerminals } from './terminal-context'
import { readStored, writeStored } from '@/lib/storage'
import { clampThinkingLevel, isThinkingLevel } from '@/lib/thinking'
import {
  appendToken,
  mergeSnapshot,
  prependMessages,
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
  Session,
  ThinkingLevel,
  ToolDecision,
} from '@/types'
import { ChatContext, type ChatContextValue } from './chat-context'
import { useServerEvents } from './events-context'
import { useProjects } from './projects-store'

const MODEL_KEY = 'agent-desk.model'
const THINKING_KEY = 'agent-desk.thinking-level'
const APPROVAL_KEY = 'agent-desk.approval-mode'
/** Per chat: the last background update this browser has seen. */
const SEEN_KEY = 'agent-desk.seen-wakes'
const NO_MESSAGES: Message[] = []

/** Messages tagged with the chat they belong to, so a stale list is never shown for another chat. */
type Transcript = { sessionId: string; messages: Message[] }
/** Cursor for the next older page of the open chat. */
type OlderPage = { sessionId: string; nextCursor: string | null }

/** Owns the chat list, the active chat's transcript, and the selected model. */
export function ChatProvider({ children }: { children: ReactNode }) {
  const projects = useProjects((state) => state.projects)
  const newChatProject = useProjects((state) => state.newChatProject)
  const setNewChatProject = useProjects((state) => state.setNewChatProject)
  const addProject = useProjects((state) => state.addProject)
  const setProjects = useProjects((state) => state.setProjects)
  const refreshProjects = useProjects((state) => state.refresh)
  const [sessions, setSessions] = useState<Session[]>([])
  const [sessionsLoaded, setSessionsLoaded] = useState(false)
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => takePendingOpen())
  const [transcript, setTranscript] = useState<Transcript | null>(null)
  const [older, setOlder] = useState<OlderPage | null>(null)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const loadingOlderRef = useRef(false)
  const [allModels, setAllModels] = useState<ModelOption[]>([])
  const [allEnabled, setAllEnabled] = useState(true)
  const [defaultModel, setDefaultModel] = useState<string | null>(null)
  const [modelsLoaded, setModelsLoaded] = useState(false)
  const [storedModel, setStoredModel] = useState<string | null>(() => readStored(MODEL_KEY))
  const [defaultThinkingLevel, setDefaultThinkingLevel] = useState<ThinkingLevel | null>(null)
  const [storedThinking, setStoredThinking] = useState<ThinkingLevel | null>(() => {
    const raw = readStored(THINKING_KEY)
    return isThinkingLevel(raw) ? raw : null
  })
  const [draftApprovalMode, setDraftApprovalMode] = useState<ApprovalMode>(() => readApprovalMode())
  const [seen, setSeen] = useState<Record<string, number>>(() => readSeen())
  const { notice, notify, dismiss: dismissNotice } = useNotice()
  const { hub, current } = useTerminals()
  const hostOnline = !hub || Boolean(current?.online)

  useEffect(() => {
    if (!hostOnline) {
      setSessionsLoaded(true)
      return
    }
    let cancelled = false
    setSessionsLoaded(false)
    Promise.all([api.listProjects(), api.listSessions()])
      .then(([projectList, sessionList]) => {
        if (cancelled) return
        setProjects(projectList)
        setSessions([...sessionList].sort((a, b) => b.updatedAt - a.updatedAt))
      })
      .catch((error: unknown) => {
        if (!cancelled) notify(errorMessage(error, 'Could not load your chats.'))
      })
      .finally(() => {
        if (!cancelled) setSessionsLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [hostOnline, notify, setProjects])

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

  const models = useMemo(() => allModels.filter((item) => item.enabled), [allModels])
  // A remembered model that is no longer offered falls back to pi's default.
  const model = models.some((item) => item.id === storedModel) ? storedModel : (defaultModel ?? models[0]?.id ?? null)
  // The level is remembered across models and clamped to what the selected one takes.
  const selectedModel = models.find((item) => item.id === model)
  const thinkingLevel = clampThinkingLevel(selectedModel, storedThinking ?? defaultThinkingLevel ?? 'medium')

  const updateMessages = useCallback((sessionId: string, update: (messages: Message[]) => Message[]) => {
    setTranscript((current) =>
      current?.sessionId === sessionId ? { sessionId, messages: update(current.messages) } : current,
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
      setOlder((current) => (current?.sessionId === event.sessionId ? null : current))
    }
    if (event.type === 'projects' && hostOnline) refreshProjects()
    if (event.type === 'models' && hostOnline) refreshModels().catch(() => {})
    if (event.type === 'hello' && hostOnline) {
      refreshProjects()
      refreshModels().catch(() => {})
      api
        .listSessions()
        .then((list) => setSessions([...list].sort((a, b) => b.updatedAt - a.updatedAt)))
        .catch(() => {})
    }
  })

  useSessionStream(activeSessionId, {
    onSnapshot: (sessionId, session, snapshot, page) => {
      setSessions((list) => upsertSession(list, session))
      setTranscript((current) => ({
        sessionId,
        messages: current?.sessionId === sessionId ? mergeSnapshot(current.messages, snapshot, page) : snapshot,
      }))
      setOlder({ sessionId, nextCursor: page?.nextCursor ?? null })
    },
    onMessage: (sessionId, message) => updateMessages(sessionId, (list) => upsertMessage(list, message)),
    onToken: (sessionId, messageId, delta) =>
      updateMessages(sessionId, (list) => appendToken(list, sessionId, messageId, delta)),
    onProjection: (sessionId, event) => updateMessages(sessionId, (list) => replaceProjection(list, event)),
    onSession: (session) => setSessions((list) => upsertSession(list, session)),
  })

  const hasOlder = older?.sessionId === activeSessionId && older.nextCursor !== null
  const loadOlder = useCallback(async () => {
    const sessionId = activeSessionId
    const cursor = older?.sessionId === sessionId ? older.nextCursor : null
    if (!sessionId || !cursor || loadingOlderRef.current) return
    loadingOlderRef.current = true
    setLoadingOlder(true)
    try {
      const page = await api.listSessionMessages(sessionId, {
        limit: api.HISTORY_PAGE_LIMIT,
        cursor,
        direction: 'before',
        view: 'summary',
      })
      setTranscript((current) =>
        current?.sessionId === sessionId
          ? { sessionId, messages: prependMessages(current.messages, page.messages) }
          : current,
      )
      setOlder({ sessionId, nextCursor: page.page?.nextCursor ?? null })
    } catch (error) {
      notify(errorMessage(error, 'Could not load earlier messages.'))
    } finally {
      loadingOlderRef.current = false
      setLoadingOlder(false)
    }
  }, [activeSessionId, notify, older])

  const expandMessage = useCallback(
    async (messageId: string) => {
      const sessionId = activeSessionId
      if (!sessionId) return
      try {
        const message = await api.getSessionMessage(sessionId, messageId)
        updateMessages(sessionId, (list) => upsertMessage(list, { ...message, body: 'full', truncated: false }))
      } catch (error) {
        notify(errorMessage(error, 'Could not load that message.'))
      }
    },
    [activeSessionId, notify, updateMessages],
  )

  const setModel = useCallback((next: string) => {
    setStoredModel(next)
    writeStored(MODEL_KEY, next)
  }, [])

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

  const activeSession = sessions.find((session) => session.id === activeSessionId) ?? null
  const approvalMode: ApprovalMode = activeSession ? activeSession.approvalMode : draftApprovalMode

  const setApprovalMode = useCallback(
    async (mode: ApprovalMode) => {
      if (!activeSessionId) {
        setDraftApprovalMode(mode)
        writeStored(APPROVAL_KEY, mode)
        return
      }
      const updated = await api.setSessionApprovalMode(activeSessionId, mode)
      setSessions((list) => upsertSession(list, updated))
      setDraftApprovalMode(mode)
      writeStored(APPROVAL_KEY, mode)
    },
    [activeSessionId],
  )

  const deleteSession = useCallback(async (id: string) => {
    await api.deleteSession(id)
    setSessions((list) => list.filter((item) => item.id !== id))
    setActiveSessionId((current) => (current === id ? null : current))
    setTranscript((current) => (current?.sessionId === id ? null : current))
    setOlder((current) => (current?.sessionId === id ? null : current))
  }, [])

  const sendMessage = useCallback(
    async (content: string, images: ImageDraft[] = []) => {
      if (!model) throw new Error('No model is available. Add an API key in Settings → Models.')
      let sessionId = activeSessionId
      if (!sessionId) {
        const projectId = newChatProject?.id
        if (!projectId) throw new Error('Add a project folder first.')
        const session = await api.createSession(projectId, draftApprovalMode)
        sessionId = session.id
        setSessions((list) => upsertSession(list, session))
        setTranscript({ sessionId, messages: [] })
        setActiveSessionId(sessionId)
      }

      const { session, userMessage } = await api.sendMessage(
        sessionId,
        content,
        model,
        images.map(({ mimeType, data, name }) => ({ mimeType, data, name })),
        selectedModel?.thinkingLevels ? thinkingLevel : undefined,
      )
      setSessions((list) => upsertSession(list, session))
      updateMessages(sessionId, (list) => upsertMessage(list, userMessage))
    },
    [activeSessionId, draftApprovalMode, model, newChatProject, selectedModel, thinkingLevel, updateMessages],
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
    if (!activeSessionId) return
    try {
      await api.stopSession(activeSessionId)
    } catch (error) {
      notify(errorMessage(error, 'Could not stop the agent.'))
    }
  }, [activeSessionId, notify])

  const compact = useCallback(async () => {
    if (!activeSessionId) throw new Error('Start the chat first.')
    if (!model) throw new Error('No model is available. Add an API key in Settings → Models.')
    const session = await api.compactSession(activeSessionId, model)
    setSessions((list) => upsertSession(list, session))
  }, [activeSessionId, model])

  const isActiveTranscript = activeSessionId !== null && transcript?.sessionId === activeSessionId
  const messages = isActiveTranscript ? transcript.messages : NO_MESSAGES
  const messagesLoaded = activeSessionId === null || isActiveTranscript
  const pendingToolCall = messages.find((item) => item.role === 'tool' && item.toolStatus === 'pending') ?? null
  const isStreaming = messages.some((item) => item.role === 'assistant' && item.status === 'streaming')
  const isWorking = activeSession?.status === 'working' || isStreaming || pendingToolCall !== null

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
      activeSessionId,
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
      unreadIds,
      models,
      allModels,
      defaultModel,
      allEnabled,
      modelsLoaded,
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
      sendMessage,
      decideToolCall,
      stop,
      compact,
      notice,
      dismissNotice,
    }),
    [
      projects,
      newChatProject,
      setNewChatProject,
      addProject,
      sessions,
      sessionsLoaded,
      activeSessionId,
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
      unreadIds,
      models,
      allModels,
      defaultModel,
      allEnabled,
      modelsLoaded,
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
      sendMessage,
      decideToolCall,
      stop,
      compact,
      notice,
      dismissNotice,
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

function readApprovalMode(): ApprovalMode {
  const raw = readStored(APPROVAL_KEY)
  return raw === 'auto' || raw === 'full' ? raw : 'ask'
}
