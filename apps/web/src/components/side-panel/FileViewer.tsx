import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FileWarning, LoaderCircle } from 'lucide-react'
import * as api from '@/api/endpoints'
import { errorMessage } from '@/api/client'
import { Button } from '@/components/ui/button'
import { languageForFile } from '@/lib/file-language'
import { loadHighlighter } from '@/lib/highlighter'
import { useServerEvents } from '@/state/events-context'
import type { LineFocus } from '@/state/side-panel-store'
import { cn } from '@/lib/utils'
import type { FileContent } from '@/types'

/** Past this many lines the rest shows as plain text, so a long file opens without a wait. */
const HIGHLIGHT_LINES = 3000
/** Lines are drawn in blocks the browser can skip while they are off screen. */
const BLOCK = 200
const LINE_HEIGHT = 20

type Loaded = { file: FileContent; lines: string[] } | { error: string }

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function splitLines(content: string) {
  const lines = content.split('\n')
  // A trailing newline ends the last line; it does not start another.
  if (lines.length > 1 && lines.at(-1) === '') lines.pop()
  return lines
}

/**
 * One project file, read-only: line numbers and syntax colours. Reads it again when the agent
 * finishes a turn in this project, since that is when files change under it. Remount (key) per path.
 */
export function FileViewer({
  scope,
  path,
  reloadToken,
  focus,
}: {
  scope: api.PanelScope
  path: string
  reloadToken: number
  /** The line a link in a reply points at. */
  focus?: LineFocus
}) {
  const { projectId, chatId } = scope
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [highlighted, setHighlighted] = useState<{ for: string[]; lines: ReactNode[] } | null>(null)

  // Bumped to read the file again: the Reload button, or the agent finishing a turn here.
  const [readToken, setReadToken] = useState(0)
  const reread = () => setReadToken((n) => n + 1)

  useEffect(() => {
    let cancelled = false
    api
      .readProjectFile({ projectId, chatId }, path)
      .then((file) => {
        if (cancelled) return
        setLoaded((previous) => {
          // Keep the same lines (and their colours) when nothing changed.
          if (previous && 'file' in previous && previous.file.content === file.content) return previous
          return { file, lines: file.content === undefined ? [] : splitLines(file.content) }
        })
      })
      .catch((error) => {
        if (!cancelled) setLoaded({ error: errorMessage(error, 'Could not read this file.') })
      })
    return () => {
      cancelled = true
    }
  }, [projectId, chatId, path, reloadToken, readToken])

  useServerEvents((event) => {
    if (event.type === 'session' && event.session.status === 'settled' && event.session.projectId === projectId) {
      reread()
    }
    if (event.type === 'hello') reread()
  })

  const lines = loaded && 'file' in loaded ? loaded.lines : null
  const language = languageForFile(path)

  useEffect(() => {
    if (!lines || !language) return
    let cancelled = false
    loadHighlighter(language)
      .then((highlighter) => {
        if (cancelled || !highlighter) return
        const head = lines.slice(0, HIGHLIGHT_LINES).join('\n')
        setHighlighted({ for: lines, lines: highlighter.highlight(head).lines })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [lines, language])

  // A third of the way down once per link; reading the file again leaves the reader where they are.
  const scrollerRef = useRef<HTMLDivElement>(null)
  const shownFocus = useRef<number | null>(null)
  const marked = focus && lines ? Math.min(focus.line, lines.length) : null
  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller || !focus || marked === null || shownFocus.current === focus.nonce) return
    shownFocus.current = focus.nonce
    scroller.scrollTop = (marked - 1) * LINE_HEIGHT - scroller.clientHeight / 3
  }, [focus, marked])

  const colours = highlighted && highlighted.for === lines ? highlighted.lines : null
  const blocks = useMemo(() => {
    if (!lines) return []
    const out: number[] = []
    for (let start = 0; start < lines.length; start += BLOCK) out.push(start)
    return out
  }, [lines])

  if (!loaded) {
    return (
      <div className="flex h-full items-center justify-center text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
      </div>
    )
  }

  if ('error' in loaded) {
    return (
      <Notice title="This file cannot be shown" detail={loaded.error}>
        <Button variant="outline" size="sm" onClick={reread}>
          Reload
        </Button>
      </Notice>
    )
  }

  const { file } = loaded
  if (file.tooLarge) {
    return (
      <Notice
        title="This file is too large to preview"
        detail={`${formatSize(file.size)}; files up to 1 MB open here.`}
      />
    )
  }
  if (file.binary) return <Notice title="Binary file" detail={`${formatSize(file.size)}; there is no text to show.`} />

  const gutter = `${Math.max(2, String(lines!.length).length)}ch`

  return (
    <div
      ref={scrollerRef}
      className="scrollbar-thin h-full overflow-auto bg-card py-2 font-mono text-[12.5px]"
      style={{ lineHeight: `${LINE_HEIGHT}px` }}
    >
      <div className="min-w-max">
        {blocks.map((start) => {
          const count = Math.min(BLOCK, lines!.length - start)
          return (
            <div
              key={start}
              style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${count * LINE_HEIGHT}px` }}
            >
              {lines!.slice(start, start + count).map((line, offset) => {
                const n = start + offset
                return (
                  <div
                    key={n}
                    data-marked={n + 1 === marked || undefined}
                    className={cn('flex', n + 1 === marked && 'bg-accent-blue-subtle')}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'sticky left-0 shrink-0 pr-4 pl-3 text-right text-muted-foreground/60 select-none',
                        n + 1 === marked ? 'bg-accent-blue-subtle' : 'bg-card',
                      )}
                      style={{ minWidth: `calc(${gutter} + 1.75rem)` }}
                    >
                      {n + 1}
                    </span>
                    <span className="pr-6 whitespace-pre text-foreground">
                      {colours?.[n] !== undefined ? <Fragment>{colours[n]}</Fragment> : line || ' '}
                    </span>
                  </div>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Notice({ title, detail, children }: { title: string; detail: string; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
      <FileWarning className="size-6 text-foreground/40" />
      <p className="text-[13px] font-medium text-foreground">{title}</p>
      <p className="max-w-[360px] text-[12px] text-muted-foreground">{detail}</p>
      {children ? <div className="mt-2">{children}</div> : null}
    </div>
  )
}
