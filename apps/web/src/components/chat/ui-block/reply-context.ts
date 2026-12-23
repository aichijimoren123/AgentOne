import { createContext } from 'react'

/** What a `Choice` can do, from where its reply sits in the transcript (MessageList). */
export type ReplyChoice = {
  /** This is the latest reply and the agent is idle, so a tap sends. */
  open: boolean
  /** The user's next message. An option with the same text is the one that was chosen. */
  answer: string | null
  send: (text: string) => Promise<void>
}

/** Without a provider (a step inside a turn's trace, anything outside a chat) choices are shown but do nothing. */
export const ReplyChoiceContext = createContext<ReplyChoice | null>(null)

export type ReplyFiles = {
  /** The chat's folder, to make an absolute path relative. */
  workspace: string
  open: (path: string, line?: number) => void
}

/** Where a `FileLink` opens. Without one, it is only the file's name. */
export const ReplyFilesContext = createContext<ReplyFiles | null>(null)
