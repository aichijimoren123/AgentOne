// Agent Desk service worker: shows a notification when a chat speaks up on its own, and opens that
// chat when the notification is clicked. It caches nothing; the app always loads from the server.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = { body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(
    (async () => {
      // Someone is looking at the desk right now; the chat itself shows the update.
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      if (data.tag !== 'test' && windows.some((client) => client.focused && client.visibilityState === 'visible'))
        return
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
