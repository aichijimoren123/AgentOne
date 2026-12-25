import { create } from 'zustand'
import { readStored, writeStored } from '@/lib/storage'
import type { ApprovalMode } from '@/types'

/**
 * Settings that belong to this browser (DESIGN.md → Settings): the agent defaults in General and the display
 * choices in Appearance. Each is one localStorage key, read once at start and written on change. The display
 * ones become attributes on <html> (`applyDisplayPrefs`); index.html applies the same before the first paint.
 */

export type ThemePref = 'system' | 'light' | 'dark'
/** Default follows the OS's Increase Contrast; Strong always uses the stronger text and lines. */
export type ContrastPref = 'default' | 'strong'
/** Default is Google Sans on desktop and the system font on phones; the others pin one everywhere. */
export type FontPref = 'default' | 'google' | 'inter' | 'system'
/** The conversation's size: Markdown, bubbles, and the message being written. */
export type TextSizePref = 'small' | 'default' | 'large'
/** Default folds a finished turn's steps into "Worked for …"; Verbose keeps them open. */
export type StepsPref = 'default' | 'verbose'
/** What Enter and the send button do while the agent works: queue for the end of the turn, or steer it now. */
export type MidTurnPref = 'queue' | 'steer'
/** Which key sends from a hardware keyboard. The other one adds a line. */
export type SendKeyPref = 'enter' | 'mod-enter'

export const PREF_KEYS = {
  theme: 'agent-desk.theme',
  contrast: 'agent-desk.contrast',
  font: 'agent-desk.font',
  textSize: 'agent-desk.text-size',
  steps: 'agent-desk.conversation-steps',
  midTurn: 'agent-desk.mid-turn',
  sendKey: 'agent-desk.send-key',
  /** The key ChatProvider has always used for a new chat's permissions, so the choice carries over. */
  approval: 'agent-desk.approval-mode',
} as const

type Prefs = {
  theme: ThemePref
  contrast: ContrastPref
  font: FontPref
  textSize: TextSizePref
  steps: StepsPref
  midTurn: MidTurnPref
  sendKey: SendKeyPref
  /** The permissions a new chat starts with (General → Global Permissions). A chat can change its own. */
  defaultApproval: ApprovalMode
}

function pick<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  const raw = readStored(key)
  return allowed.includes(raw as T) ? (raw as T) : fallback
}

export function readPrefs(): Prefs {
  return {
    theme: pick(PREF_KEYS.theme, ['system', 'light', 'dark'], 'system'),
    contrast: pick(PREF_KEYS.contrast, ['default', 'strong'], 'default'),
    font: pick(PREF_KEYS.font, ['default', 'google', 'inter', 'system'], 'default'),
    textSize: pick(PREF_KEYS.textSize, ['small', 'default', 'large'], 'default'),
    steps: pick(PREF_KEYS.steps, ['default', 'verbose'], 'default'),
    midTurn: pick(PREF_KEYS.midTurn, ['queue', 'steer'], 'queue'),
    sendKey: pick(PREF_KEYS.sendKey, ['enter', 'mod-enter'], 'enter'),
    defaultApproval: pick(PREF_KEYS.approval, ['ask', 'auto', 'full'], 'ask'),
  }
}

type PrefsState = Prefs & {
  set: <K extends keyof Prefs>(key: K, value: Prefs[K]) => void
}

const STORAGE_KEY: Record<keyof Prefs, string> = {
  theme: PREF_KEYS.theme,
  contrast: PREF_KEYS.contrast,
  font: PREF_KEYS.font,
  textSize: PREF_KEYS.textSize,
  steps: PREF_KEYS.steps,
  midTurn: PREF_KEYS.midTurn,
  sendKey: PREF_KEYS.sendKey,
  defaultApproval: PREF_KEYS.approval,
}

export const usePrefs = create<PrefsState>((set) => ({
  ...readPrefs(),
  set: (key, value) => {
    writeStored(STORAGE_KEY[key], value)
    set({ [key]: value } as Partial<Prefs>)
  },
}))

/** The queries the display prefs fall back to when left on their defaults. */
export const DARK_QUERY = '(prefers-color-scheme: dark)'
export const MORE_CONTRAST_QUERY = '(prefers-contrast: more)'

/**
 * Writes the display prefs onto <html>: `.dark` for the theme (System follows the OS), `data-contrast="more"`
 * for Strong or the OS's Increase Contrast, and `data-font` / `data-text-size` when not on the default.
 */
export function applyDisplayPrefs(
  prefs: Pick<Prefs, 'theme' | 'contrast' | 'font' | 'textSize'>,
  root: HTMLElement = document.documentElement,
) {
  const media = (query: string) => typeof window.matchMedia === 'function' && window.matchMedia(query).matches
  const dark = prefs.theme === 'dark' || (prefs.theme === 'system' && media(DARK_QUERY))
  root.classList.toggle('dark', dark)
  const more = prefs.contrast === 'strong' || media(MORE_CONTRAST_QUERY)
  if (more) root.dataset.contrast = 'more'
  else delete root.dataset.contrast
  if (prefs.font === 'default') delete root.dataset.font
  else root.dataset.font = prefs.font
  if (prefs.textSize === 'default') delete root.dataset.textSize
  else root.dataset.textSize = prefs.textSize
  // The browser chrome: index.html gives one color per OS appearance; a pinned theme sets both to its own.
  for (const meta of root.ownerDocument.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const forDark = prefs.theme === 'system' ? meta.media.includes('dark') : dark
    meta.content = forDark ? '#0c0c0e' : '#fafafa'
  }
}

/**
 * Keeps <html> in step with the prefs and with the OS (appearance and contrast) while the page is open.
 * Called once from main.tsx; returns a cleanup for tests.
 */
export function followDisplayPrefs() {
  const apply = () => applyDisplayPrefs(usePrefs.getState())
  apply()
  const queries = [DARK_QUERY, MORE_CONTRAST_QUERY].map((query) => window.matchMedia(query))
  for (const query of queries) query.addEventListener('change', apply)
  const unsubscribe = usePrefs.subscribe(apply)
  return () => {
    for (const query of queries) query.removeEventListener('change', apply)
    unsubscribe()
  }
}
