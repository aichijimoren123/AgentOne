import type { Database } from 'bun:sqlite'
import { getSession } from '../chat/session-store.ts'
import { plainPreview, type PushKind, type PushMessage } from './push.ts'

/**
 * When a chat is worth a notification (docs/plan/lody-m1.md, L2). A wake turn is not: it already
 * notifies when it speaks up. Three things are:
 * - the turn finished, but the user is not watching: they left, or it took long enough to leave;
 * - a tool is waiting for approval, the one thing a backgrounded turn cannot get past;
 * - the turn failed.
 *
 * The desk publishes nothing itself: `signal` is called from the agent, and whoever wires the two up
 * decides where the message goes (Web Push here, a hub's push on a terminal).
 */

/** A turn shorter than this is not worth a "finished": whoever started it is still looking. */
export const SHORT_TURN_MS = 10_000

export type TurnSignal =
  | { kind: 'finished'; sessionId: string; text: string; startedAt: number }
  | { kind: 'error'; sessionId: string; error: string }
  | { kind: 'approval'; sessionId: string; toolName: string; input: unknown }

export function createTurnNotifier({
  db,
  notify,
  now = Date.now,
  shortTurnMs = SHORT_TURN_MS,
}: {
  db: Database
  notify: (message: PushMessage) => void
  now?: () => number
  /** A turn that ended sooner than this is not worth waking a phone for. Tests shorten it. */
  shortTurnMs?: number
}) {
  /** The chat's title, and the tag that makes a newer notification replace the older one. */
  function subject(sessionId: string) {
    const session = getSession(db, sessionId)
    if (!session) return null
    return { title: session.title, tag: `session:${sessionId}` }
  }

  return {
    signal(signal: TurnSignal) {
      const who = subject(signal.sessionId)
      if (!who) return
      if (signal.kind === 'finished') {
        if (now() - signal.startedAt < shortTurnMs) return
        const body = plainPreview(signal.text, 120)
        if (!body) return
        notify({ kind: 'finished', ...who, body })
        return
      }
      if (signal.kind === 'error') {
        notify({ kind: 'error', ...who, body: `Something went wrong: ${plainPreview(signal.error, 120)}` })
        return
      }
      notify({
        kind: 'approval',
        title: who.title,
        // An approval replaces nothing: it waits, and a finished turn after it should not hide it.
        tag: `${who.tag}:approval`,
        body: approvalBody(signal.toolName, signal.input),
      })
    },
  }
}

export type TurnNotifier = ReturnType<typeof createTurnNotifier>

/** What is waiting, in the words the card uses: a command, a file, or the tool's own name. */
export function approvalBody(toolName: string, input: unknown) {
  const args = (input ?? {}) as { command?: unknown; path?: unknown }
  if (typeof args.command === 'string' && args.command.trim()) return `Wants to run: ${clip(args.command, 80)}`
  if (typeof args.path === 'string' && args.path.trim()) return `Wants to change: ${clip(args.path, 80)}`
  if (toolName.startsWith('mcp__')) {
    const name = toolName.split('__').slice(1).join(' / ')
    return `Wants to use: ${clip(name, 80)}`
  }
  return `Wants to use: ${clip(toolName, 80)}`
}

function clip(text: string, max: number) {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  return oneLine.length <= max ? oneLine : `${oneLine.slice(0, max - 1)}…`
}

export type { PushKind }
