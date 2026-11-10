import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { ApiError, api } from '@/lib/api'
import type { Me, Message, ModelId, Project, ServerEvent, Session, SurfaceId, Whoami } from '@/types'

type Connection = 'loading' | 'down' | 'unpaired' | 'ready'
type NarrowPane = 'sessions' | 'surface' | null

type DeskContextValue = {
  connection: Connection
  me: Me | null
  projects: Project[]
  sessions: Session[]
  messages: Message[]
  selectedId: string | null
  selected: Session | null
  search: string
  setSearch: (value: string) => void
  surface: SurfaceId | null
  openSurface: (id: SurfaceId) => void
  closeSurface: () => void
  model: ModelId
  setModel: (model: ModelId) => void
  sectionsOpen: { working: boolean; settled: boolean }
  toggleSection: (section: 'working' | 'settled') => void
  pairingError: string | null
  pairingBusy: boolean
  pair: (code: string) => Promise<void>
  retry: () => void
  selectSession: (id: string) => void
  createSession: (projectId?: string) => Promise<void>
  createProject: (name: string, workspacePath: string) => Promise<void>
  renameSession: (title: string) => Promise<void>
  send: (content: string) => Promise<void>
  decide: (toolId: string, decision: 'approve' | 'deny') => Promise<void>
  abort: () => Promise<void>
  logout: () => Promise<void>
  pendingTool: Message | null
  streaming: boolean
  toast: string | null
  narrowPane: NarrowPane
  setNarrowPane: (pane: NarrowPane) => void
  now: number
  composerRef: RefObject<HTMLTextAreaElement | null>
}

const DeskContext = createContext<DeskContextValue | null>(null)

export function DeskProvider({ children }: { children: ReactNode }) {
  const [bootId, setBootId] = useState(0)
  const [connection, setConnection] = useState<Connection>('loading')
  const [me, setMe] = useState<Me | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [sessions, setSessions] = useState<Session[]>([])
  const [messages, setMessages] = useState<Message[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [surface, setSurface] = useState<SurfaceId | null>(null)
  const [model, setModel] = useState<ModelId>('desk-mock')
  const [sectionsOpen, setSectionsOpen] = useState({ working: true, settled: true })
  const [pairingError, setPairingError] = useState<string | null>(null)
  const [pairingBusy, setPairingBusy] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [narrowPane, setNarrowPane] = useState<NarrowPane>(null)
  const [now, setNow] = useState(() => Date.now())
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const selectedRef = useRef<string | null>(null)
  const streamEpoch = useRef(0)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const notify = useCallback((message: string) => {
    setToast(message)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 4200)
  }, [])

  const upsertSession = useCallback((session: Session) => {
    setSessions((current) => {
      const next = current.filter((item) => item.id !== session.id)
      next.push(session)
      next.sort((a, b) => b.updatedAt - a.updatedAt)
      return next
    })
  }, [])

  const upsertMessage = useCallback((message: Message) => {
    setMessages((current) => {
      const index = current.findIndex((item) => item.id === message.id)
      if (index === -1) return [...current, message]
      const existing = current[index]
      if (
        message.status === 'streaming' &&
        existing.content.length > message.content.length &&
        existing.content.startsWith(message.content)
      ) {
        const next = current.slice()
        next[index] = { ...message, content: existing.content }
        return next
      }
      const next = current.slice()
      next[index] = message
      return next
    })
  }, [])

  useEffect(() => {
    selectedRef.current = selectedId
  }, [selectedId])

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    let cancelled = false

    async function load() {
      setConnection('loading')
      try {
        const health = await fetch('/api/health')
        if (!health.ok) throw new Error('down')
      } catch {
        if (!cancelled) setConnection('down')
        return
      }

      try {
        const who = await api<Whoami>('/api/whoami')
        if (!who.paired) {
          if (!cancelled) setConnection('unpaired')
          return
        }
        const profile: Me = { device: who.device, dataDir: who.dataDir, version: who.version }
        const [projectPayload, sessionPayload] = await Promise.all([
          api<{ projects: Project[] }>('/api/projects'),
          api<{ sessions: Session[] }>('/api/sessions'),
        ])
        if (cancelled) return
        setMe(profile)
        setProjects(projectPayload.projects)
        setSessions(sessionPayload.sessions)
        const first = sessionPayload.sessions[0] ?? null
        selectedRef.current = first?.id ?? null
        setSelectedId(first?.id ?? null)
        if (first) {
          const transcript = await api<{ messages: Message[] }>(`/api/sessions/${first.id}/messages`)
          if (cancelled) return
          setMessages(transcript.messages)
        } else {
          setMessages([])
        }
        setConnection('ready')
      } catch (error) {
        if (cancelled) return
        if (error instanceof ApiError && error.status === 401) {
          setConnection('unpaired')
          return
        }
        setConnection('down')
      }
    }

    void load()
    return () => {
      cancelled = true
    }
  }, [bootId])

  useEffect(() => {
    if (connection !== 'ready' || !selectedId) return
    const sessionId = selectedId
    const source = new EventSource(`/api/sessions/${sessionId}/stream`)

    const onSnapshot = (event: Event) => {
      const data = readEvent<{ session: Session; messages: Message[] }>(event)
      if (!data || data.session.id !== sessionId || selectedRef.current !== sessionId) return
      streamEpoch.current += 1
      upsertSession(data.session)
      setMessages(data.messages)
    }
    const onMessage = (event: Event) => {
      const data = readEvent<Extract<ServerEvent, { type: 'message' }>>(event)
      if (!data || selectedRef.current !== sessionId) return
      upsertMessage(data.message)
    }
    const onToken = (event: Event) => {
      const data = readEvent<Extract<ServerEvent, { type: 'token' }>>(event)
      if (!data || selectedRef.current !== sessionId) return
      setMessages((current) => {
        const index = current.findIndex((item) => item.id === data.messageId)
        if (index === -1) {
          return [
            ...current,
            {
              id: data.messageId,
              sessionId,
              role: 'assistant',
              content: data.delta,
              toolName: null,
              toolInput: null,
              toolStatus: null,
              toolPhase: null,
              approvalId: null,
              sourceId: null,
              status: 'streaming',
              createdAt: Date.now(),
            },
          ]
        }
        const next = current.slice()
        const existing = next[index]
        next[index] = {
          ...existing,
          content: existing.content + data.delta,
          status: 'streaming',
        }
        return next
      })
    }
    const onSession = (event: Event) => {
      const data = readEvent<Extract<ServerEvent, { type: 'session' }>>(event)
      if (!data) return
      upsertSession(data.session)
    }

    source.addEventListener('snapshot', onSnapshot)
    source.addEventListener('upsert', onMessage)
    source.addEventListener('token', onToken)
    source.addEventListener('session', onSession)

    return () => {
      source.close()
    }
  }, [connection, selectedId, upsertMessage, upsertSession])

  const selectSession = useCallback((id: string) => {
    const epoch = streamEpoch.current
    selectedRef.current = id
    setSelectedId(id)
    setNarrowPane(null)
    void api<{ messages: Message[] }>(`/api/sessions/${id}/messages`)
      .then((payload) => {
        if (selectedRef.current !== id) return
        if (streamEpoch.current !== epoch) return
        setMessages(payload.messages)
      })
      .catch((error: unknown) => {
        notify(error instanceof Error ? error.message : 'Could not open that session.')
      })
  }, [notify])

  const focusComposer = useCallback(() => {
    queueMicrotask(() => composerRef.current?.focus())
  }, [])

  const createSession = useCallback(
    async (projectId?: string) => {
      const resolved =
        projectId ??
        sessions.find((session) => session.id === selectedId)?.projectId ??
        projects[0]?.id
      if (!resolved) {
        notify('Create a project before starting a chat.')
        return
      }
      try {
        const payload = await api<{ session: Session }>('/api/sessions', {
          method: 'POST',
          body: JSON.stringify({ projectId: resolved }),
        })
        upsertSession(payload.session)
        selectedRef.current = payload.session.id
        setSelectedId(payload.session.id)
        setMessages([])
        setNarrowPane(null)
        focusComposer()
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Could not start a chat.')
      }
    },
    [focusComposer, notify, projects, selectedId, sessions, upsertSession],
  )

  const createProject = useCallback(
    async (name: string, workspacePath: string) => {
      const payload = await api<{ project: Project }>('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name, workspacePath }),
      })
      setProjects((current) => [...current, payload.project].sort((a, b) => a.name.localeCompare(b.name)))
      await createSession(payload.project.id)
    },
    [createSession],
  )

  const renameSession = useCallback(
    async (title: string) => {
      if (!selectedId) return
      try {
        const payload = await api<{ session: Session }>(`/api/sessions/${selectedId}`, {
          method: 'PATCH',
          body: JSON.stringify({ title }),
        })
        if (payload.session) upsertSession(payload.session)
      } catch (error) {
        notify(error instanceof Error ? error.message : 'Could not rename the session.')
      }
    },
    [notify, selectedId, upsertSession],
  )

  const send = useCallback(
    async (content: string) => {
      if (!selectedId) return
      const payload = await api<{ session: Session; userMessage: Message }>(
        `/api/sessions/${selectedId}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({ content, model }),
        },
      )
      upsertSession(payload.session)
      upsertMessage(payload.userMessage)
    },
    [model, selectedId, upsertMessage, upsertSession],
  )

  const abort = useCallback(async () => {
    if (!selectedId) return
    await api(`/api/sessions/${selectedId}/abort`, { method: 'POST' })
  }, [selectedId])

  const decide = useCallback(
    async (toolId: string, decision: 'approve' | 'deny') => {
      const prior = { current: null as Message | null }
      setMessages((current) => {
        prior.current = current.find((message) => message.id === toolId) ?? null
        return current.map((message) =>
          message.id === toolId
            ? {
                ...message,
                toolStatus: decision === 'approve' ? 'approved' : 'denied',
                status: 'complete',
              }
            : message,
        )
      })
      try {
        await api(`/api/tool-calls/${toolId}/decision`, {
          method: 'POST',
          body: JSON.stringify({ decision, model }),
        })
      } catch (error) {
        const snapshot = prior.current
        if (snapshot) {
          setMessages((current) => current.map((message) => (message.id === snapshot.id ? snapshot : message)))
        }
        notify(error instanceof Error ? error.message : 'Could not record that decision.')
        throw error
      }
    },
    [model, notify],
  )

  const pair = useCallback(async (code: string) => {
    setPairingBusy(true)
    setPairingError(null)
    try {
      await api('/api/pair', {
        method: 'POST',
        body: JSON.stringify({ code, label: 'This browser' }),
      })
      setBootId((value) => value + 1)
    } catch (error) {
      setPairingError(error instanceof ApiError ? error.message : 'Could not pair this browser.')
    } finally {
      setPairingBusy(false)
    }
  }, [])

  const logout = useCallback(async () => {
    try {
      await api('/api/logout', { method: 'POST' })
    } catch {
      // The cookie is cleared locally either way; the server may already be gone.
    }
    setMe(null)
    setProjects([])
    setSessions([])
    setMessages([])
    selectedRef.current = null
    setSelectedId(null)
    setSurface(null)
    setConnection('unpaired')
  }, [])

  const retry = useCallback(() => setBootId((value) => value + 1), [])

  const openSurface = useCallback((id: SurfaceId) => {
    setSurface(id)
    setNarrowPane('surface')
  }, [])

  const closeSurface = useCallback(() => {
    setSurface(null)
    setNarrowPane(null)
  }, [])

  const toggleSection = useCallback((section: 'working' | 'settled') => {
    setSectionsOpen((current) => ({ ...current, [section]: !current[section] }))
  }, [])

  const selected = sessions.find((session) => session.id === selectedId) ?? null
  const pendingTool = messages.find((message) => message.role === 'tool' && message.toolStatus === 'pending') ?? null
  const streaming = messages.some((message) => message.status === 'streaming')

  const value = useMemo<DeskContextValue>(
    () => ({
      connection,
      me,
      projects,
      sessions,
      messages,
      selectedId,
      selected,
      search,
      setSearch,
      surface,
      openSurface,
      closeSurface,
      model,
      setModel,
      sectionsOpen,
      toggleSection,
      pairingError,
      pairingBusy,
      pair,
      retry,
      selectSession,
      createSession,
      createProject,
      renameSession,
      send,
      decide,
      abort,
      logout,
      pendingTool,
      streaming,
      toast,
      narrowPane,
      setNarrowPane,
      now,
      composerRef,
    }),
    [
      closeSurface,
      connection,
      createProject,
      createSession,
      decide,
      abort,
      logout,
      me,
      messages,
      model,
      narrowPane,
      now,
      openSurface,
      pair,
      pairingBusy,
      pairingError,
      pendingTool,
      projects,
      renameSession,
      retry,
      search,
      sectionsOpen,
      selectSession,
      selected,
      selectedId,
      send,
      sessions,
      streaming,
      surface,
      toast,
      toggleSection,
    ],
  )

  return <DeskContext.Provider value={value}>{children}</DeskContext.Provider>
}

export function useDesk() {
  const value = useContext(DeskContext)
  if (!value) throw new Error('useDesk must be used inside DeskProvider')
  return value
}

function readEvent<T>(event: Event): T | null {
  if (!(event instanceof MessageEvent) || typeof event.data !== 'string') return null
  try {
    return JSON.parse(event.data) as T
  } catch {
    return null
  }
}
