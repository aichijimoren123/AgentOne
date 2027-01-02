import { useEffect, useRef } from 'react'
import { Search, SquarePen, X } from 'lucide-react'
import { useKeyboardDismissed } from '@/hooks/use-keyboard-inset'
import { useKeyboardLift } from '@/hooks/use-keyboard-lift'
import { useStillFocus } from '@/hooks/use-still-focus'

export type ListSearch = {
  label: string
  query: string
  onChange: (value: string) => void
  inset: number
  /** A one-shot focus request from the shell (⌘K). */
  searchOpen: boolean
  onSearchOpenChange: (open: boolean) => void
}

/** Both phone lists have the same dock. Only the pencil opens a chat; typing here never edits a draft. */
export function PhoneListDock({ search, onCompose }: { search: ListSearch; onCompose: () => void }) {
  const { label, query, onChange, inset, searchOpen, onSearchOpenChange } = search
  const input = useRef<HTMLInputElement>(null)
  const stillFocus = useStillFocus()
  useKeyboardLift(input, true, inset)
  useKeyboardDismissed(true, () => input.current?.blur())

  useEffect(() => {
    if (!searchOpen) return
    input.current?.focus({ preventScroll: true })
    onSearchOpenChange(false)
  }, [searchOpen, onSearchOpenChange])

  return (
    <div data-keyboard-open={inset ? '' : undefined} style={inset ? { paddingBottom: inset } : undefined}>
      <div data-keyboard-dock="" className="relative flex items-center gap-3">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-x-3 -top-5 -bottom-[max(0.75rem,env(safe-area-inset-bottom,0px))] bg-linear-to-t from-grouped via-grouped/70 to-transparent"
        />
        <button
          type="button"
          data-new-chat-bar=""
          data-expanded="false"
          aria-label="New chat"
          className="phone-composer-glass press-grow relative flex size-[50px] shrink-0 items-center justify-center rounded-[25px] border text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onCompose}
        >
          <SquarePen className="size-[22px]" strokeWidth={1.9} aria-hidden="true" />
        </button>
        <div
          data-expanded="false"
          data-list-search=""
          className="phone-composer-glass relative flex h-[50px] min-w-0 flex-1 items-center rounded-[25px] border focus-within:ring-2 focus-within:ring-accent-blue/50"
        >
          <label className="flex h-full min-w-0 flex-1 items-center gap-2 pl-4">
            <Search className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              {...stillFocus}
              ref={input}
              type="search"
              aria-label={label}
              placeholder="Search"
              enterKeyHint="search"
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Escape' && query) {
                  event.preventDefault()
                  onChange('')
                } else if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
              }}
              className="h-full min-w-0 flex-1 appearance-none bg-transparent text-body! text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
            />
          </label>
          {query ? (
            <button
              type="button"
              aria-label="Clear search"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange('')
                input.current?.focus({ preventScroll: true })
              }}
              className="mr-0.5 flex size-11 shrink-0 items-center justify-center rounded-full active:opacity-60"
            >
              <X
                className="size-[18px] rounded-full bg-muted-foreground p-0.5 text-background"
                strokeWidth={3}
                aria-hidden="true"
              />
            </button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
