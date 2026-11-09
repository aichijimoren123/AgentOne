import { ChevronLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatStamp } from '@/lib/format'
import { useDesk } from '@/state/desk'
import { SURFACES, findSurface } from './surfaces'

export function SurfacePanel() {
  const desk = useDesk()
  const current = desk.surface ? findSurface(desk.surface) : null

  return (
    <aside className="surface" aria-label="Surfaces">
      <div className="surface-head">
        {current ? (
          <Button type="button" variant="ghost" size="icon-sm" aria-label="All surfaces" onClick={desk.closeSurface}>
            <ChevronLeft />
          </Button>
        ) : null}
        <h2>{current ? current.label : 'Open a Surface'}</h2>
      </div>
      {current ? (
        <div className="surface-body">
          {current.id === 'device' ? <DeviceCard /> : (
            <>
              <h3>{current.label}</h3>
              <p>{current.empty}</p>
            </>
          )}
        </div>
      ) : (
        <ul className="surface-list">
          {SURFACES.map((surface) => {
            const Icon = surface.icon
            return (
              <li key={surface.id}>
                <button type="button" className="surface-item" onClick={() => desk.openSurface(surface.id)}>
                  <Icon size={16} />
                  {surface.label}
                  <kbd>{surface.shortcut}</kbd>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </aside>
  )
}

function DeviceCard() {
  const { me, logout } = useDesk()
  if (!me) return <p>This browser is not paired.</p>
  return (
    <>
      <h3>{me.device.label}</h3>
      <p>This browser holds a local session cookie. Forgetting it prints a new pairing code in the server terminal.</p>
      <dl className="device-meta">
        <div>
          <dt>Paired</dt>
          <dd>{formatStamp(me.device.pairedAt)}</dd>
        </div>
        <div>
          <dt>Last seen</dt>
          <dd>{me.device.lastSeenAt ? formatStamp(me.device.lastSeenAt) : 'Just now'}</dd>
        </div>
        <div>
          <dt>Data</dt>
          <dd>{me.dataDir}</dd>
        </div>
      </dl>
      <Button type="button" variant="outline" onClick={() => void logout()}>
        Forget this browser
      </Button>
    </>
  )
}
