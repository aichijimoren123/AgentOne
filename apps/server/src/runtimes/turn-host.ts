import type { Database } from 'bun:sqlite'
import { recordTurnRollup, turnRollupMissing } from '../changes/turn-rollup.ts'
import type { AttachmentStore } from '../chat/attachments.ts'
import { deleteMessage, getSession, insertMessage, setSessionStatus } from '../chat/session-store.ts'
import type { UploadDTO, UploadStore } from '../chat/uploads.ts'
import type { Hub } from '../events/hub.ts'
import type { TurnSignal } from '../push/turn-notify.ts'
import type { MessageDTO, SessionDTO } from '../types.ts'
import type { Unsent } from './runtime.ts'

/** Marking a chat settled is retried after 200ms, 400ms, … 3.2s, then left to the next start. */
const SETTLE_RETRIES = 5
const SETTLE_RETRY_MS = 200

export type TurnHostOptions = {
  db: Database
  hub: Hub
  attachments?: AttachmentStore
  /** Files sent with messages: a message taken back hands its files back as drafts. */
  uploads?: UploadStore
  /** Called when something happened the user might want to know about away from the screen. */
  onTurnSignal?: (signal: TurnSignal) => void
}

/**
 * What every runtime needs around a turn, whatever its agent: which chats are busy, marking them working and
 * settled, telling browsers, reporting a failure, and giving unsent messages back. One per runtime.
 */
export function createTurnHost({ db, hub, attachments, uploads, onTurnSignal = () => {} }: TurnHostOptions) {
  /** Chats with a turn in flight, from the POST until the agent settles. */
  const running = new Set<string>()
  let closed = false

  const publishMessage = (message: MessageDTO | null) => {
    if (message) hub.publish(message.sessionId, { type: 'message', message })
  }
  const publishSession = (session: SessionDTO | null) => {
    if (session) hub.publish(session.id, { type: 'session', session })
  }

  /**
   * Runs a write the chat can do without. A failure is logged, never thrown: thrown from a turn's
   * `finally` it became an unhandled rejection, and Bun ends the process on those.
   */
  function safely(what: string, write: () => void) {
    try {
      write()
      return true
    } catch (error) {
      console.error(`could not ${what}`, error)
      return false
    }
  }

  /** A patch can touch many files. Refresh once, on the next read or before publishing settled. */
  function invalidateTurnFiles(sessionId: string) {
    db.query('UPDATE sessions SET turn_rollup_at = NULL WHERE id = ? AND turn_rollup_at IS NOT NULL').run(sessionId)
  }

  /** Marks the chat settled, retrying a few times: a chat left `working` in the database looks stuck to every browser. */
  function settle(sessionId: string, attempt = 0) {
    if (closed || running.has(sessionId)) return
    const done = safely('mark the chat settled', () => {
      if (turnRollupMissing(db, sessionId)) {
        const session = getSession(db, sessionId)
        if (session) recordTurnRollup(db, sessionId, session.workspacePath)
      }
      publishSession(setSessionStatus(db, sessionId, 'settled'))
    })
    if (!done && attempt < SETTLE_RETRIES) {
      setTimeout(() => settle(sessionId, attempt + 1), SETTLE_RETRY_MS * 2 ** attempt).unref?.()
    }
  }

  /** Marks the chat working, or takes back the claim: a chat in `running` that never starts stays busy forever. */
  function claim(sessionId: string, mark: () => SessionDTO | null) {
    running.add(sessionId)
    try {
      const next = mark()
      publishSession(next)
      return next
    } catch (error) {
      running.delete(sessionId)
      throw error
    }
  }

  function failTurn(sessionId: string, error: unknown) {
    const text = error instanceof Error ? error.message : String(error)
    safely('notify that the turn failed', () => onTurnSignal({ kind: 'error', sessionId, error: text }))
    publishMessage(
      insertMessage(db, {
        sessionId,
        role: 'assistant',
        content: `**The agent could not run.** ${text}`,
        status: 'complete',
      }),
    )
  }

  /** The newest thing the agent said, for a "finished" notification's line. */
  function lastReplyText(sessionId: string) {
    const row = db
      .query<{ content: string }, [string]>(
        `SELECT content FROM messages WHERE session_id = ? AND role = 'assistant' AND content != ''
         ORDER BY display_order DESC, item_order DESC, rowid DESC LIMIT 1`,
      )
      .get(sessionId)
    return row?.content ?? ''
  }

  /** The uploads a message gives back, as `pictures` (shown to the model) and `files` (read by path). */
  function takeUploads(row: MessageDTO): { pictures?: UploadDTO[]; files?: UploadDTO[] } {
    const held = uploads?.dropMessageRefs(row.id) ?? []
    const shown = new Set(row.attachments.filter((item) => !item.path).map((item) => item.id))
    const pictures = held.filter((item) => shown.has(item.id))
    const files = held.filter((item) => !shown.has(item.id))
    return { ...(pictures.length ? { pictures } : {}), ...(files.length ? { files } : {}) }
  }

  /**
   * Takes back a message that never reached the agent: the row goes, and its text, how many images it lost (the ones
   * sent inside the message are not kept) and its uploads, drafts again, go to whoever stopped the turn.
   */
  function takeBack(messageId: string): Unsent | null {
    const row = deleteMessage(db, messageId)
    if (!row) return null
    const held = takeUploads(row)
    const images = row.attachments.filter((item) => !item.path).length - (held.pictures?.length ?? 0)
    attachments?.remove(row.attachments)
    hub.publish(row.sessionId, { type: 'message-removed', messageId })
    return { text: row.content, images, ...held }
  }

  return {
    running,
    publishMessage,
    safely,
    invalidateTurnFiles,
    settle,
    claim,
    failTurn,
    lastReplyText,
    takeBack,
    /** The desk is closing: turns still finishing write nothing more. */
    close() {
      closed = true
    },
  }
}
