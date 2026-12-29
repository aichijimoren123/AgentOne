/** The server pings every 15s. Silence well past that means the connection is dead even if it looks open. */
const STALE_AFTER_MS = 40_000

/**
 * An EventSource that reconnects when the server goes quiet. `onEvent` gets every named event
 * in `types` with its parsed JSON. Every connect starts with the server's first event (a snapshot
 * or hello), so a reconnect is enough to resync. Returns a function that closes it for good.
 */
export function openEventStream(
  url: string,
  types: string[],
  onEvent: (type: string, data: unknown) => void,
  onDisconnect?: () => void,
) {
  let source: EventSource | null = null
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let closed = false

  const keepAlive = () => {
    clearTimeout(watchdog)
    watchdog = setTimeout(connect, STALE_AFTER_MS)
  }

  function connect() {
    if (closed) return
    source?.close()
    const next = new EventSource(url)
    source = next
    if (onDisconnect) next.addEventListener('error', onDisconnect)
    next.addEventListener('open', keepAlive)
    next.addEventListener('ping', keepAlive)
    for (const type of types) {
      next.addEventListener(type, (event) => {
        keepAlive()
        if (!(event instanceof MessageEvent) || typeof event.data !== 'string') return
        let data: unknown
        try {
          data = JSON.parse(event.data)
        } catch {
          return // Ignore malformed frames; the next connect resyncs.
        }
        onEvent(type, data)
      })
    }
    keepAlive()
  }

  connect()
  return () => {
    closed = true
    clearTimeout(watchdog)
    source?.close()
  }
}
