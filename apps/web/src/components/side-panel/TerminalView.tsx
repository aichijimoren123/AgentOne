import { useEffect, useRef, useState } from 'react'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { LoaderCircle, SquareTerminal } from 'lucide-react'
import * as api from '@/api/endpoints'
import { useColorScheme, type ColorScheme } from '@/lib/color-scheme'
import type { Shell } from '@/types'

/** Keystrokes typed within this window go out as one request: a fast typist is not one POST a key. */
const INPUT_DELAY_MS = 6
/** A resize is sent once the drag settles, not on every frame. */
const RESIZE_DELAY_MS = 120
/** Backoff for a stream that dropped; a normal reconnect is instant (the browser retries itself). */
const RECONNECT_DELAYS_MS = [500, 1_000, 2_000, 5_000, 10_000]

type Snapshot = { offset: number; data: string; truncated: boolean; shell: Shell }

/** Menlo first: on every Mac, and what Terminal.app and VS Code use; `ui-monospace` is CSS-only. */
const TERMINAL_FONT =
  'Menlo, Monaco, "SF Mono", Consolas, "DejaVu Sans Mono", "Liberation Mono", "Courier New", monospace'

/** xterm's palette, in the workbench's graphite and semantic colours rather than its defaults. */
const LIGHT_THEME = {
  background: '#ffffff',
  foreground: '#191919',
  cursor: '#191919',
  cursorAccent: '#ffffff',
  selectionBackground: '#dbeafe',
  black: '#191919',
  red: '#d4402b',
  green: '#16a34a',
  yellow: '#d97706',
  blue: '#2563eb',
  magenta: '#7c3aed',
  cyan: '#0e7490',
  white: '#e5e5e5',
  brightBlack: '#686868',
  brightRed: '#b91c1c',
  brightGreen: '#15803d',
  brightYellow: '#a16207',
  brightBlue: '#1d4ed8',
  brightMagenta: '#6d28d9',
  brightCyan: '#0e7490',
  brightWhite: '#f9f9f9',
}

/**
 * The dark palette: the vessel (#161618) behind the ink (#ededef), the dark semantic hues (Signal Blue #5b93f7,
 * Vermilion #f26b55, Ready Green #4cc477, Approval Amber #f2a33a), and brighter steps for the bright colors.
 */
const DARK_THEME = {
  background: '#161618',
  foreground: '#ededef',
  cursor: '#ededef',
  cursorAccent: '#161618',
  selectionBackground: '#2b3c5b',
  black: '#3f3f46',
  red: '#f26b55',
  green: '#4cc477',
  yellow: '#f2a33a',
  blue: '#5b93f7',
  magenta: '#c084fc',
  cyan: '#22d3ee',
  white: '#d4d4d8',
  brightBlack: '#8b8b94',
  brightRed: '#ff8a75',
  brightGreen: '#6ee7a0',
  brightYellow: '#fbbf5a',
  brightBlue: '#82b0ff',
  brightMagenta: '#d8b4fe',
  brightCyan: '#67e8f9',
  brightWhite: '#fafafa',
}

function themeFor(scheme: ColorScheme) {
  return scheme === 'dark' ? DARK_THEME : LIGHT_THEME
}

/** The server sends bytes base64-encoded; xterm takes them as bytes so split UTF-8 is safe. */
function bytesOf(base64: string) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function endedText(shell: Shell) {
  const exit = shell.exit
  if (!exit) return 'Terminal closed.'
  if (exit.signal) return `Process ended (${exit.signal}).`
  return `Process exited (code ${exit.code ?? 0}).`
}

type TerminalViewProps = {
  shell: Shell
  /** Fits the terminal to the panel once the tab is on screen; a hidden one cannot be measured. */
  visible: boolean
  onShell: (shell: Shell) => void
  /** The shell exited or was closed: the tab keeps the output and offers a new terminal. */
  onEnded: (reason: string) => void
}

/**
 * One terminal: xterm for drawing, the shell's SSE stream for output, and small POSTs for keystrokes
 * and resizes. The stream counts bytes from the shell's start, so a reconnect asks only for what
 * this view has not drawn; the shell keeps running (and its output) while the browser is away.
 */
export function TerminalView({ shell, visible, onShell, onEnded }: TerminalViewProps) {
  const host = useRef<HTMLDivElement>(null)
  const refit = useRef<(() => void) | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const latest = useRef({ onShell, onEnded })
  const scheme = useColorScheme()
  const schemeRef = useRef(scheme)
  const terminalRef = useRef<Terminal | null>(null)

  useEffect(() => {
    latest.current = { onShell, onEnded }
  })

  // The OS appearance can change while the shell runs: repaint with the other palette, keep the session.
  useEffect(() => {
    schemeRef.current = scheme
    if (terminalRef.current) terminalRef.current.options.theme = themeFor(scheme)
  }, [scheme])

  useEffect(() => {
    const element = host.current
    if (!element) return

    const terminal = new Terminal({
      // A named stack, not `var(--font-mono)`: xterm measures one cell itself, and a font it cannot
      // resolve is measured as one thing and drawn as another (letters spread apart).
      fontFamily: TERMINAL_FONT,
      fontSize: 12,
      lineHeight: 1.2,
      letterSpacing: 0,
      cursorBlink: true,
      scrollback: 10_000,
      theme: themeFor(schemeRef.current),
    })
    terminalRef.current = terminal
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.loadAddon(new WebLinksAddon((_event, uri) => window.open(uri, '_blank', 'noopener')))
    terminal.open(element)

    // Nothing sent yet: the first fit always tells the shell the panel's size.
    let sent = { cols: 0, rows: 0 }
    const resize = (cols: number, rows: number) => {
      if (cols < 2 || rows < 2) return
      if (cols === sent.cols && rows === sent.rows) return
      sent = { cols, rows }
      void api.resizeShell(shell.id, cols, rows).then(
        (payload) => latest.current.onShell(payload.shell),
        () => {},
      )
    }
    let fitTimer: ReturnType<typeof setTimeout> | undefined
    // Only a visible terminal has a size; `visible` (below) calls this again when the tab shows.
    refit.current = () => {
      if (element.offsetParent === null) return
      try {
        fit.fit()
      } catch {
        return
      }
      if (fitTimer) clearTimeout(fitTimer)
      fitTimer = setTimeout(() => resize(terminal.cols, terminal.rows), RESIZE_DELAY_MS)
    }

    // Input: buffered for a few milliseconds, then one POST.
    let pending = ''
    let inputTimer: ReturnType<typeof setTimeout> | undefined
    const flushInput = () => {
      if (inputTimer) clearTimeout(inputTimer)
      inputTimer = undefined
      const data = pending
      pending = ''
      if (!data) return
      void api.sendShellInput(shell.id, data).catch(() => setNotice('The terminal is not reachable.'))
    }
    const typed = terminal.onData((data) => {
      pending += data
      inputTimer ??= setTimeout(flushInput, INPUT_DELAY_MS)
    })
    // A paste of raw bytes goes out whole rather than through the keystroke buffer.
    const pasted = terminal.onBinary((data) => {
      pending += data
      flushInput()
    })

    const observer = new ResizeObserver(() => refit.current?.())
    observer.observe(element)

    // Output: the shell's stream, resumed from the last byte this view has drawn.
    let drawn = 0
    let source: EventSource | null = null
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempt = 0
    let stopped = false

    const end = (text: string) => {
      stopped = true
      source?.close()
      latest.current.onEnded(text)
    }

    const connect = (since: number) => {
      if (stopped) return
      const stream = new EventSource(api.shellStreamUrl(shell.id, since))
      source = stream
      stream.addEventListener('snapshot', (event) => {
        const snapshot = JSON.parse((event as MessageEvent).data) as Snapshot
        if (snapshot.truncated) terminal.write('\r\n\x1b[90m[earlier output was dropped]\x1b[0m\r\n')
        const bytes = bytesOf(snapshot.data)
        drawn = snapshot.offset + bytes.length
        if (bytes.length > 0) terminal.write(bytes)
        latest.current.onShell(snapshot.shell)
        if (snapshot.shell.exit) end(endedText(snapshot.shell))
      })
      stream.addEventListener('output', (event) => {
        const chunk = JSON.parse((event as MessageEvent).data) as { offset: number; data: string }
        const bytes = bytesOf(chunk.data)
        if (chunk.offset + bytes.length <= drawn) return // Drawn already, before a reconnect.
        // A gap means the dropped part never reached the buffer; carry on from where it resumes.
        drawn = chunk.offset + bytes.length
        terminal.write(bytes)
      })
      stream.addEventListener('exit', (event) => {
        const data = JSON.parse((event as MessageEvent).data) as { shell: Shell }
        latest.current.onShell(data.shell)
        end(endedText(data.shell))
      })
      stream.addEventListener('closed', () => end('Terminal closed.'))
      stream.addEventListener('error', () => {
        if (stopped) return
        stream.close()
        const delay = RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)] ?? 10_000
        attempt += 1
        setNotice('Reconnecting…')
        if (retry) clearTimeout(retry)
        retry = setTimeout(() => connect(drawn), delay)
      })
      stream.addEventListener('open', () => {
        attempt = 0
        setNotice(null)
      })
    }

    connect(0)
    refit.current()
    // Cells measured before the font finished loading are too wide or narrow: measure again once it has.
    void document.fonts?.ready.then(() => {
      if (stopped) return
      terminal.options.fontFamily = TERMINAL_FONT
      refit.current?.()
    })
    terminal.focus()

    return () => {
      stopped = true
      terminalRef.current = null
      flushInput()
      if (retry) clearTimeout(retry)
      if (fitTimer) clearTimeout(fitTimer)
      source?.close()
      observer.disconnect()
      typed.dispose()
      pasted.dispose()
      fit.dispose()
      terminal.dispose()
      refit.current = null
    }
    // A tab keeps its shell for its whole life; a reconnect is handled above, not by remounting.
  }, [shell.id])

  useEffect(() => {
    if (visible) refit.current?.()
  }, [visible])

  return (
    <div className="relative min-h-0 flex-1 bg-background">
      <div
        ref={host}
        className="h-full w-full px-3 py-2 [&_.xterm]:h-full"
        onClick={() => host.current?.querySelector<HTMLElement>('.xterm-helper-textarea')?.focus()}
      />
      {notice ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
          <span
            role="status"
            className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[12px] text-muted-foreground shadow-sm"
          >
            <LoaderCircle className="size-3 animate-spin" />
            {notice}
          </span>
        </div>
      ) : null}
      {shell.exit ? (
        <div className="pointer-events-none absolute inset-x-0 top-0 flex justify-center p-2">
          <span className="flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-[12px] text-muted-foreground shadow-sm">
            <SquareTerminal className="size-3" />
            {endedText(shell)}
          </span>
        </div>
      ) : null}
    </div>
  )
}
