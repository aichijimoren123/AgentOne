import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import type { Session } from '@/types'
import { PhoneSessionRow } from './PhoneSessionRow'
import { Sheet } from '@/components/common/Sheet'
import { filterSessionsByTitle } from './session-list-view'

const MEASURE_CAP = 30
const FILTER_MS = 180

type PhoneSessionSearchProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  sessions: Session[]
  now: number
  showWorkspace: boolean
  showUpdated: boolean
  onSelect: (id: string) => void
}

/** Bottom sheet that filters this host's sessions by title. A result opens that chat. */
export function PhoneSessionSearch({
  open,
  onOpenChange,
  sessions,
  now,
  showWorkspace,
  showUpdated,
  onSelect,
}: PhoneSessionSearchProps) {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const positionsRef = useRef<Map<string, number>>(new Map())
  const prevQueryRef = useRef(query)
  const matches = filterSessionsByTitle(sessions, query)
  const visibleKey = matches.map((session) => session.id).join('\n')

  function changeOpen(next: boolean) {
    onOpenChange(next)
    if (!next) {
      setQuery('')
      positionsRef.current.clear()
    }
  }

  useEffect(() => {
    if (!open) return
    const id = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [open])

  useEffect(() => {
    const clear = () => positionsRef.current.clear()
    window.addEventListener('resize', clear)
    return () => window.removeEventListener('resize', clear)
  }, [])

  useLayoutEffect(() => {
    const list = listRef.current
    if (!open || !list) {
      positionsRef.current.clear()
      prevQueryRef.current = query
      return
    }

    const queryChanged = prevQueryRef.current !== query
    prevQueryRef.current = query

    const scroller = list.closest('.overflow-y-auto')
    const view = scroller instanceof HTMLElement ? scroller.getBoundingClientRect() : null
    const listTop = list.getBoundingClientRect().top
    const next = new Map<string, number>()
    const rows = [...list.querySelectorAll<HTMLElement>('[data-session-row-id]')]
    const reduced = prefersReducedMotion()
    let measured = 0

    for (const row of rows) {
      const id = row.dataset.sessionRowId
      if (!id) continue
      const rect = row.getBoundingClientRect()
      if (view && rect.bottom < view.top - 24) continue
      if (view && rect.top > view.bottom + 24) break
      if (measured >= MEASURE_CAP) break
      measured += 1

      const transformY = typeof DOMMatrix === 'function' ? new DOMMatrix(getComputedStyle(row).transform).m42 : 0
      for (const anim of row.getAnimations?.() ?? []) anim.cancel()
      const layoutTop = rect.top - listTop - transformY
      next.set(id, layoutTop)

      if (!queryChanged || positionsRef.current.size === 0 || typeof row.animate !== 'function') continue
      const prevTop = positionsRef.current.get(id)
      if (reduced) {
        if (prevTop === undefined) {
          const anim = row.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 150,
            easing: 'ease-out',
            fill: 'both',
          })
          anim.onfinish = () => anim.cancel()
        }
        continue
      }

      if (prevTop !== undefined) {
        const delta = prevTop + transformY - layoutTop
        if (Math.abs(delta) >= 1) {
          const anim = row.animate([{ transform: `translate3d(0, ${delta}px, 0)` }, { transform: 'none' }], {
            duration: FILTER_MS,
            easing: 'ease-in-out',
            fill: 'both',
          })
          anim.onfinish = () => anim.cancel()
        }
      } else {
        const anim = row.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 140,
          delay: 90,
          easing: 'ease-out',
          fill: 'backwards',
        })
        anim.onfinish = () => anim.cancel()
      }
    }

    positionsRef.current = next
  }, [open, query, visibleKey])

  return (
    <Sheet
      open={open}
      onOpenChange={changeOpen}
      title="Search"
      header={
        <label className="flex h-11 items-center gap-2 rounded-xl bg-muted px-3">
          <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            placeholder="Sessions..."
            aria-label="Search sessions"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      }
    >
      {matches.length === 0 ? (
        <p className="px-sheet py-8 text-center text-subhead text-muted-foreground">No matching sessions</p>
      ) : (
        <ul ref={listRef} className="[--row-inset:var(--sheet-inset)]">
          {matches.map((session) => (
            <li key={session.id} data-session-row-id={session.id}>
              <PhoneSessionRow
                session={session}
                now={now}
                showWorkspace={showWorkspace}
                showUpdated={showUpdated}
                onSelect={onSelect}
              />
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  )
}
