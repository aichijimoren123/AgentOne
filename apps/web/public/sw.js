// Agent Desk service worker: shows a notification when a chat speaks up, and opens that chat when the
// notification is clicked. It caches nothing; the app always loads from the server.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

/**
 * The chat each window says it is showing (docs/plan/lody-m1.md, L2). In memory only: if the browser
 * stops this worker, the map is empty and `shouldShow` falls back to the older, quieter rule.
 */
const viewing = new Map()

/** Whether this notification should pop up. Kept in step with apps/web/src/lib/sw-policy.ts. */
function shouldShow(data, windows) {
  if (data.tag === 'test' || data.kind === 'test') return true
  const inFront = windows.some((client) => client.focused && client.visibilityState === 'visible')
  if (!inFront) return true
  if (!data.sessionId) return false
  const seen = [...viewing.keys()]
  if (seen.length === 0) return false
  return !seen.includes(data.sessionId)
}

self.addEventListener('message', (event) => {
  const data = event.data
  if (!data || data.type !== 'viewing') return
  const source = event.source
  if (!source || !source.id) return
  // `null` means this window is not showing a chat (settings, the host list).
  if (data.sessionId) viewing.set(source.id, data.sessionId)
  else viewing.delete(source.id)
})

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      // Forget windows that went away, so a stale id does not keep a chat quiet forever.
      for (const id of viewing.keys()) {
        if (!windows.some((client) => client.id === id)) viewing.delete(id)
      }
      if (!shouldShow(data, windows)) return
      await self.registration.showNotification(data.title || 'Agent Desk', {
        body: data.body || '',
        tag: data.tag || undefined,
        data: { sessionId: data.sessionId || null, terminalId: data.terminalId || null },
        icon: '/favicon.svg',
      })
    })(),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const sessionId = event.notification.data && event.notification.data.sessionId
  // On a hub, the terminal the chat is on.
  const terminalId = event.notification.data && event.notification.data.terminalId
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const open = windows[0]
      if (open) {
        await open.focus()
        if (sessionId) open.postMessage({ type: 'open-session', sessionId, terminalId })
        return
      }
      const query = sessionId
        ? `?session=${encodeURIComponent(sessionId)}${terminalId ? `&terminal=${encodeURIComponent(terminalId)}` : ''}`
        : ''
      await self.clients.openWindow(`/${query}`)
    })(),
  )
})
