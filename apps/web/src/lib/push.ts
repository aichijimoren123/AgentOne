import * as api from '@/api/endpoints'

/**
 * Browser side of push notifications. Needs a secure context: https, or this machine's own browser
 * on localhost. A phone opening the desk over plain http on the LAN cannot subscribe.
 */

export type PushState =
  { kind: 'unsupported'; reason: string } | { kind: 'denied' } | { kind: 'off' } | { kind: 'on'; endpoint: string }

export async function pushState(): Promise<PushState> {
  const unsupported = whyUnsupported()
  if (unsupported) return { kind: 'unsupported', reason: unsupported }
  if (Notification.permission === 'denied') return { kind: 'denied' }
  const registration = await navigator.serviceWorker.getRegistration('/')
  const subscription = await registration?.pushManager.getSubscription()
  if (!subscription) return { kind: 'off' }
  // The server may have dropped it (it failed, or this browser was revoked and paired again).
  const { endpoints } = await api.getPush()
  if (!endpoints.includes(subscription.endpoint)) return { kind: 'off' }
  return { kind: 'on', endpoint: subscription.endpoint }
}

/** Asks for permission, subscribes with the desk's key, and registers the subscription. */
export async function enablePush() {
  const unsupported = whyUnsupported()
  if (unsupported) throw new Error(unsupported)
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Notifications are blocked for this site in the browser settings.')
  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' })
  await navigator.serviceWorker.ready
  const { publicKey } = await api.getPush()
  let subscription = await registration.pushManager.getSubscription()
  // A subscription made with another key (the desk's data was reset) cannot be used.
  if (subscription && !sameKey(subscription.options.applicationServerKey, publicKey)) {
    await subscription.unsubscribe()
    subscription = null
  }
  subscription ??= await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: decodeKey(publicKey),
  })
  await api.savePushSubscription(subscription.toJSON())
}

export async function disablePush() {
  const registration = await navigator.serviceWorker?.getRegistration('/')
  const subscription = await registration?.pushManager.getSubscription()
  await api.removePushSubscription(subscription?.endpoint)
  await subscription?.unsubscribe()
}

/** A chat to open once the app has switched to the terminal it is on (hub only). */
let pendingSession: string | null = null

export function deferOpen(sessionId: string) {
  pendingSession = sessionId
}

export function takePendingOpen() {
  const sessionId = pendingSession
  pendingSession = null
  return sessionId
}

/**
 * Opens the chat a clicked notification points at: from the URL on a fresh tab, or a message from
 * the worker. On a hub `terminalId` names the terminal the chat is on.
 */
export function listenForOpenRequests(open: (sessionId: string, terminalId: string | null) => void) {
  const params = new URLSearchParams(window.location.search)
  const fromUrl = params.get('session')
  if (fromUrl) {
    open(fromUrl, params.get('terminal'))
    params.delete('session')
    params.delete('terminal')
    const query = params.toString()
    history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`)
  }
  if (!('serviceWorker' in navigator)) return () => {}
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { type?: string; sessionId?: string; terminalId?: string | null } | null
    if (data?.type === 'open-session' && data.sessionId) open(data.sessionId, data.terminalId ?? null)
  }
  navigator.serviceWorker.addEventListener('message', onMessage)
  return () => navigator.serviceWorker.removeEventListener('message', onMessage)
}

/**
 * Tells the service worker which chat this window shows, so only that chat's notifications stay quiet
 * (docs/plan/lody-m1.md, L2). `null` for a page that shows no chat (settings, the host list).
 */
export function reportViewing(sessionId: string | null) {
  const worker = navigator.serviceWorker?.controller
  if (!worker) return
  worker.postMessage({ type: 'viewing', sessionId })
}

function whyUnsupported() {
  if (!window.isSecureContext) {
    return 'Browsers only allow notifications over https or on this machine (localhost). Open the desk that way to turn them on.'
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    return 'This browser does not support push notifications.'
  }
  return null
}

function decodeKey(base64url: string) {
  const padded = base64url
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(base64url.length / 4) * 4, '=')
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

function sameKey(current: ArrayBuffer | null, publicKey: string) {
  if (!current) return false
  const expected = decodeKey(publicKey)
  const actual = new Uint8Array(current)
  return actual.length === expected.length && actual.every((byte, index) => byte === expected[index])
}
