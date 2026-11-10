import { useEffect, useState } from 'react'
import { PanelLeft, PanelRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDesk } from '@/state/desk'
import { Composer } from './Composer'
import { Gate } from './PairingScreen'
import { Sidebar } from './Sidebar'
import { SurfacePanel } from './SurfacePanel'
import { SURFACE_BY_KEY } from './surfaces'
import { Transcript } from './Transcript'

export function Desk() {
  const desk = useDesk()
  const { connection, openSurface, closeSurface } = desk

  useEffect(() => {
    if (connection !== 'ready') return
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target
      if (target instanceof HTMLElement) {
        const tag = target.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || target.isContentEditable) return
      }
      if (event.key === 'Escape') {
        closeSurface()
        return
      }
      const surface = SURFACE_BY_KEY[event.key.toLowerCase()]
      if (!surface) return
      event.preventDefault()
      openSurface(surface)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeSurface, connection, openSurface])

  if (connection !== 'ready') return <Gate />

  return (
    <div className="desk" data-pane={desk.narrowPane ?? undefined}>
      <Sidebar />
      <main className="center">
        <Header />
        <Transcript />
        <Composer />
      </main>
      <SurfacePanel />
      {desk.toast ? (
        <div className="toast" role="status">
          {desk.toast}
        </div>
      ) : null}
    </div>
  )
}

function Header() {
  const desk = useDesk()
  const session = desk.selected
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(session?.title ?? '')

  useEffect(() => {
    setEditing(false)
    setTitle(session?.title ?? '')
  }, [session?.id, session?.title])

  async function commit() {
    const next = title.trim()
    setEditing(false)
    if (!session || !next || next === session.title) {
      setTitle(session?.title ?? '')
      return
    }
    await desk.renameSession(next)
  }

  return (
    <header className="center-header">
      <div className="narrow-only">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Show sessions"
          onClick={() => desk.setNarrowPane(desk.narrowPane === 'sessions' ? null : 'sessions')}
        >
          <PanelLeft />
        </Button>
      </div>
      {session ? (
        <nav className="crumbs" aria-label="Session">
          <span className="crumb-project">{session.projectName}</span>
          <span className="crumb-sep">/</span>
          {editing ? (
            <input
              className="crumb-input"
              value={title}
              aria-label="Session title"
              autoFocus
              onChange={(event) => setTitle(event.target.value)}
              onBlur={() => void commit()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void commit()
                }
                if (event.key === 'Escape') {
                  setTitle(session.title)
                  setEditing(false)
                }
              }}
            />
          ) : (
            <button type="button" className="crumb-title" onClick={() => setEditing(true)}>
              {session.title}
            </button>
          )}
        </nav>
      ) : (
        <nav className="crumbs" aria-label="Session">
          <span className="crumb-project">Agent Desk</span>
        </nav>
      )}
      {session?.interrupted ? <span className="crumb-path">Interrupted. Not replayed.</span> : null}
      {session ? <span className="crumb-path">{session.engine === 'pi' ? 'Pi' : 'Mock'} · {session.workspacePath}</span> : null}
      <div className="narrow-only">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Show surfaces"
          onClick={() => desk.setNarrowPane(desk.narrowPane === 'surface' ? null : 'surface')}
        >
          <PanelRight />
        </Button>
      </div>
    </header>
  )
}
