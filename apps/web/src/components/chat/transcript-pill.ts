/**
 * The look of a quiet text button that stands on its own in the transcript: "Worked for …" and "Show full
 * message" (DESIGN.md → Conversation Flow). Plain muted text at rest, a pill under the pointer or a finger.
 * The left margin cancels the padding, so the label stays on the prose's left edge. Callers add their own
 * alignment, vertical margins, and touch hit area (`after:`).
 */
export const transcriptPill =
  'relative -ml-2 flex h-6 w-fit max-w-full items-center gap-0.5 rounded-(--radius-control) px-2 text-[13px] leading-[18px] text-muted-foreground transition-colors outline-none select-none hoverable:hover:bg-surface-hover hoverable:hover:text-foreground active:bg-foreground/12 active:text-foreground active:duration-0 focus-visible:ring-3 focus-visible:ring-ring/50 touch:after:absolute touch:after:inset-x-0'
