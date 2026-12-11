import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { FilePlusCorner, LoaderCircle, Search } from 'lucide-react'
import * as api from '@/api/endpoints'
import { errorMessage } from '@/api/client'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { baseName, dirName } from '@/lib/file-language'
import { FileIcon } from '@/lib/file-icons'
import { cn } from '@/lib/utils'
import type { FileSearchResult } from '@/types'

type Results = { query: string; items: FileSearchResult[]; error: string | null }

type FilesHomeProps = {
  scope: api.PanelScope
  recents: string[]
  /** Bumped to focus the search box (the toolbar's search button). */
  focusToken: number
  onOpenFile: (path: string, newTab: boolean) => void
  onRevealFolder: (path: string) => void
}

/** A Files tab before it shows a file: search the project, and the files opened recently. */
export function FilesHome({ scope, recents, focusToken, onOpenFile, onRevealFolder }: FilesHomeProps) {
  const { projectId, chatId } = scope
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<Results | null>(null)
  const [selected, setSelected] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const trimmed = query.trim()

  useEffect(() => {
    if (focusToken) inputRef.current?.focus()
  }, [focusToken])

  // Search as the user types, a moment after they pause.
  useEffect(() => {
    if (!trimmed) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      api
        .searchProjectFiles({ projectId, chatId }, trimmed)
        .then((items) => {
          if (!cancelled) setResults({ query: trimmed, items, error: null })
        })
        .catch((error) => {
          if (!cancelled) setResults({ query: trimmed, items: [], error: errorMessage(error, 'Search failed.') })
        })
    }, 120)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [projectId, chatId, trimmed])

  const searching = trimmed !== ''
  const items: FileSearchResult[] = searching
    ? (results?.items ?? [])
    : recents.map((path) => ({ path, kind: 'file' as const }))
  const pending = searching && results?.query !== trimmed
  const active = Math.min(selected, Math.max(0, items.length - 1))

  function choose(item: FileSearchResult, newTab = false) {
    if (item.kind === 'dir') onRevealFolder(item.path)
    else onOpenFile(item.path, newTab)
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') setSelected((index) => Math.min(items.length - 1, index + 1))
    else if (event.key === 'ArrowUp') setSelected((index) => Math.max(0, index - 1))
    else if (event.key === 'Enter' && items[active]) choose(items[active], event.metaKey || event.ctrlKey)
    else if (event.key === 'Escape' && query) setQuery('')
    else return
    event.preventDefault()
  }

  return (
    <div className="scrollbar-thin h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[460px] px-6 pt-16 pb-10">
        <label className="flex h-8 items-center gap-2 rounded-full border border-input bg-card px-3 text-muted-foreground focus-within:border-foreground/25">
          <Search className="size-3.5 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setSelected(0)
            }}
            onKeyDown={onKeyDown}
            placeholder="Files, Folders..."
            aria-label="Search files and folders"
            className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
          />
          {pending ? <LoaderCircle className="size-3.5 shrink-0 animate-spin" /> : null}
        </label>

        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-disabled="true"
                className="mt-6 flex h-8 cursor-default items-center gap-2 px-2 text-[13px] text-foreground opacity-45"
              />
            }
          >
            <FilePlusCorner className="size-4" />
            New File
          </TooltipTrigger>
          <TooltipContent side="right">Editing is off for now</TooltipContent>
        </Tooltip>

        <p className="mt-6 mb-1.5 px-2 text-[12px] text-muted-foreground">{searching ? 'Results' : 'Recents'}</p>
        {items.length ? (
          <ul role="listbox" aria-label={searching ? 'Search results' : 'Recent files'}>
            {items.map((item, index) => {
              const dir = dirName(item.path)
              return (
                <li key={`${item.kind}:${item.path}`} role="option" aria-selected={searching && index === active}>
                  <button
                    type="button"
                    title={item.path}
                    onMouseEnter={() => setSelected(index)}
                    onClick={(event: MouseEvent) => choose(item, event.metaKey || event.ctrlKey)}
                    className={cn(
                      'flex h-8 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 text-left text-[13px] hover:bg-surface-hover',
                      searching && index === active && 'bg-surface-hover',
                    )}
                  >
                    <FileIcon name={baseName(item.path)} kind={item.kind} />
                    <span className="shrink-0 text-foreground">{baseName(item.path)}</span>
                    {dir ? <span className="min-w-0 truncate text-muted-foreground">{dir}</span> : null}
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <p className="px-2 py-1 text-[13px] text-muted-foreground">
            {searching
              ? pending
                ? 'Searching…'
                : (results?.error ?? 'No files or folders match.')
              : 'Files you open show up here.'}
          </p>
        )}
      </div>
    </div>
  )
}
