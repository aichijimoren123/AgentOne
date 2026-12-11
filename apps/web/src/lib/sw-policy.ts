/**
 * Whether a push notification should pop up (docs/plan/lody-m1.md, L2).
 *
 * The worker itself is `public/sw.js`, served as-is: it cannot import a module without a bundler step,
 * so it carries a copy of `shouldShow`. This file is the copy that is tested, and the two are kept
 * word-for-word in step by `sw-policy.test.ts` and the comment above the copy.
 *
 * The old rule was "any visible desk window blocks everything". That is too broad: working in chat A
 * should not hide that chat B just finished. The page now tells the worker which chat it is showing,
 * and only that chat's notifications stay quiet.
 */

export type PushDecision = { kind?: string; sessionId?: string | null; tag?: string }

/** A window the worker knows about, as `clients.matchAll` reports it. */
export type ViewedWindow = { focused: boolean; visibilityState: string }

/**
 * `viewing` is the chat the focused window says it shows, or null when the page has not said (or the
 * worker was restarted and lost the message). Unknown falls back to the old, quieter rule: a window in
 * front means the user is here, so nothing pops.
 */
export function shouldShow(data: PushDecision, windows: ViewedWindow[], viewing: string | null | undefined) {
  // A test the user asked for always shows, even from the settings page it was started on.
  if (data.tag === 'test' || data.kind === 'test') return true
  const inFront = windows.some((client) => client.focused && client.visibilityState === 'visible')
  if (!inFront) return true
  if (!data.sessionId) return false
  // The page has not told us which chat it shows yet: keep the old rule rather than risk a duplicate.
  if (viewing === undefined) return false
  return viewing !== data.sessionId
}
