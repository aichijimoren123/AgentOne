import { useId, useState, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react'
import { AlertDialog } from '@base-ui/react/alert-dialog'
import { Check, ChevronRight, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PhoneSwitchTrack } from './phone-controls'
import { CARD_RADIUS, useSquircle } from '@/lib/squircle'

/*
 * Phone forms and settings pages (DESIGN.md → Phone → Forms), the way iOS Settings builds them: white inset-grouped
 * cards on the grouped background, one thing per row, 17px text, rows at least 48px tall. A row names what it holds
 * and either shows a value with a chevron (it opens a page), holds a switch, or is a field. Collections (providers,
 * browsers, schedules) are a row with a count that opens a list. Destructive actions are a red row at the bottom
 * and confirm in an action sheet. Errors and hints go under the card in Footnote, never in a dialog.
 */

/** A page's padding inside the sheet. */
export function PhonePage({ children }: { children: ReactNode }) {
  return <div className="px-4 pt-1 pb-10">{children}</div>
}

/** A card of rows with an optional title above and a note below. */
export function PhoneGroup({
  title,
  footer,
  label,
  children,
  className,
}: {
  title?: ReactNode
  footer?: ReactNode
  /** The list's accessible name when there is no title. */
  label?: string
  children: ReactNode
  className?: string
}) {
  const titleId = useId()
  // Continuous corners, like the settings cards (lib/squircle.ts).
  const card = useSquircle<HTMLUListElement>({ radius: CARD_RADIUS })
  return (
    <section className={cn('pt-6 first:pt-2', className)}>
      {title ? (
        <h3 id={titleId} className="px-4 pb-1.5 text-subhead text-muted-foreground">
          {title}
        </h3>
      ) : null}
      <ul
        ref={card}
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : label}
        className="overflow-hidden rounded-(--radius-card) bg-card"
      >
        {children}
      </ul>
      {footer ? <div className="px-4 pt-1.5 text-footnote text-muted-foreground">{footer}</div> : null}
    </section>
  )
}

const rowButton =
  'flex w-full items-stretch pl-4 text-left transition-colors select-none active:bg-foreground/12 active:duration-0 disabled:opacity-40 disabled:active:bg-transparent'
/** The row's content; the hairline starts where the text does, like iOS. */
const rowLine =
  'flex min-h-12 min-w-0 flex-1 items-center gap-3 border-b border-border-subtle py-2.5 pr-4 group-last:border-b-0'

function RowText({ title, subtitle, tone }: { title: ReactNode; subtitle?: ReactNode; tone?: 'muted' }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className={cn('truncate text-body', tone === 'muted' && 'text-muted-foreground')}>{title}</span>
      {subtitle ? <span className="text-footnote text-muted-foreground">{subtitle}</span> : null}
    </span>
  )
}

/** A row that opens a page: title, optional subtitle, a value, and a chevron. */
export function PhoneNavRow({
  title,
  subtitle,
  value,
  leading,
  caution,
  onClick,
  disabled,
}: {
  title: ReactNode
  subtitle?: ReactNode
  value?: ReactNode
  leading?: ReactNode
  caution?: boolean
  onClick: () => void
  disabled?: boolean
}) {
  return (
    <li className="group">
      <button type="button" onClick={onClick} disabled={disabled} className={rowButton}>
        {leading ? <span className="flex shrink-0 items-center pr-3">{leading}</span> : null}
        <span className={rowLine}>
          <RowText title={title} subtitle={subtitle} />
          {value !== undefined && value !== null ? (
            <span
              className={cn(
                'max-w-[45%] shrink-0 truncate text-body',
                caution ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              {value}
            </span>
          ) : null}
          <ChevronRight className="size-[18px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
        </span>
      </button>
    </li>
  )
}

/** A row with a switch; the whole row toggles it. */
export function PhoneSwitchRow({
  title,
  subtitle,
  checked,
  onChange,
  disabled,
}: {
  title: string
  subtitle?: ReactNode
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}) {
  return (
    <li className="group">
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={rowButton}
      >
        <span className={rowLine}>
          <RowText title={title} subtitle={subtitle} />
          <PhoneSwitchTrack checked={checked} />
        </span>
      </button>
    </li>
  )
}

/** A row that only shows something: a title and a value or note, no action. */
export function PhoneInfoRow({
  title,
  subtitle,
  value,
  leading,
}: {
  title: ReactNode
  subtitle?: ReactNode
  value?: ReactNode
  leading?: ReactNode
}) {
  return (
    <li className="group flex items-stretch pl-4">
      {leading ? <span className="flex shrink-0 items-center pr-3">{leading}</span> : null}
      <span className={rowLine}>
        <RowText title={title} subtitle={subtitle} />
        {value !== undefined && value !== null ? (
          <span className="shrink-0 text-body text-muted-foreground">{value}</span>
        ) : null}
      </span>
    </li>
  )
}

/** One choice in a list of them: a check on the chosen one. */
export function PhoneCheckRow({
  title,
  subtitle,
  selected,
  caution,
  onClick,
}: {
  title: ReactNode
  subtitle?: ReactNode
  selected: boolean
  caution?: boolean
  onClick: () => void
}) {
  return (
    <li className="group">
      <button type="button" aria-pressed={selected} onClick={onClick} className={rowButton}>
        <span className={rowLine}>
          <span className="flex min-w-0 flex-1 flex-col">
            <span className={cn('text-body', caution && 'text-destructive')}>{title}</span>
            {subtitle ? <span className="text-footnote text-muted-foreground">{subtitle}</span> : null}
          </span>
          {selected ? (
            <Check
              className={cn('size-5 shrink-0', caution ? 'text-destructive' : 'text-accent-blue')}
              aria-hidden="true"
            />
          ) : null}
        </span>
      </button>
    </li>
  )
}

/** A row that is a button: blue for an action, red for a destructive one; centered when it stands alone. */
export function PhoneButtonRow({
  children,
  onClick,
  tone = 'action',
  disabled,
  type = 'button',
}: {
  children: ReactNode
  onClick?: () => void
  tone?: 'action' | 'destructive'
  disabled?: boolean
  type?: 'button' | 'submit'
}) {
  return (
    <li className="group">
      <button
        type={type}
        onClick={onClick}
        disabled={disabled}
        className={cn(
          'flex min-h-12 w-full items-center justify-center px-4 py-2.5 text-body transition-colors select-none active:bg-foreground/12 active:duration-0 disabled:opacity-40 disabled:active:bg-transparent',
          tone === 'destructive' ? 'text-destructive' : 'text-accent-blue',
        )}
      >
        {children}
      </button>
    </li>
  )
}

/**
 * A field as a row: the label on the left at a fixed width, the input filling the rest, like iOS's Mail account
 * form. Inputs are 17px so iOS never zooms, and the field's type picks the keyboard.
 */
export function PhoneFieldRow({
  label,
  className,
  ...input
}: Omit<ComponentProps<'input'>, 'className'> & { label: string; className?: string }) {
  const id = useId()
  return (
    <li className="group flex items-stretch pl-4">
      <span className={cn(rowLine, 'gap-2 py-0')}>
        <label htmlFor={id} className="w-[38%] shrink-0 truncate text-body">
          {label}
        </label>
        <input
          id={id}
          {...input}
          className={cn(
            'h-12 min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-faint',
            className,
          )}
        />
      </span>
    </li>
  )
}

/** A field with no label beside it, filling the row: a key to paste, a single name. */
export function PhoneWideFieldRow({ className, ...input }: ComponentProps<'input'>) {
  return (
    <li className="group flex items-stretch pl-4">
      <span className={cn(rowLine, 'py-0')}>
        <input
          {...input}
          className={cn(
            'h-12 min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-faint',
            className,
          )}
        />
      </span>
    </li>
  )
}

/** The search field above a long list: Control Fill, rounded, Body text. */
export function PhoneSearchField({
  value,
  onChange,
  placeholder,
  label,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  label?: string
}) {
  return (
    <label className="mt-2 flex h-11 items-center gap-2 rounded-xl bg-control-fill px-3">
      <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        enterKeyHint="search"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        onChange={(event) => onChange(event.target.value)}
      />
    </label>
  )
}

/** A note under a form: red for an error (announced), green for a success. */
export function PhoneFormNote({ tone, children }: { tone: 'error' | 'success'; children: ReactNode }) {
  return (
    <p
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn('px-4 pt-2 text-footnote', tone === 'error' ? 'text-destructive' : 'text-success')}
    >
      {children}
    </p>
  )
}

/** The text button at the right of the sheet's title bar: Save, Add. Bold, blue, gray while it cannot go. */
export function PhoneBarAction({
  children,
  onClick,
  disabled,
  form,
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  /** Submits this form instead of calling `onClick`, so the keyboard's Go and the button do the same thing. */
  form?: string
}) {
  return (
    <button
      type={form ? 'submit' : 'button'}
      form={form}
      data-bar-action=""
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-10 items-center rounded-full bg-accent-blue px-4 text-body font-semibold text-white transition-colors select-none active:bg-accent-blue/80 active:duration-0 disabled:bg-control-fill disabled:text-faint"
    >
      {children}
    </button>
  )
}

/**
 * The iOS action sheet for a destructive choice: the question, the red action, and Cancel apart below it,
 * from the bottom of the screen.
 */
export function PhoneConfirmSheet({
  open,
  onOpenChange,
  message,
  action,
  onConfirm,
  busy,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  message: ReactNode
  action: string
  onConfirm: () => void
  busy?: boolean
}) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        {/* Rendered even nested in the Settings sheet, where Base UI leaves a nested backdrop out by default. */}
        <AlertDialog.Backdrop
          forceRender
          className="fixed inset-0 z-50 bg-black/35 transition-opacity duration-200 data-ending-style:opacity-0 data-starting-style:opacity-0"
        />
        <AlertDialog.Popup className="fixed inset-x-2 bottom-[max(0.5rem,env(safe-area-inset-bottom,0px))] z-50 flex flex-col gap-2 outline-none transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] data-ending-style:translate-y-[110%] data-starting-style:translate-y-[110%] motion-reduce:transition-none">
          <div className="overflow-hidden rounded-[14px] bg-card">
            <AlertDialog.Description className="border-b border-border-subtle px-4 py-3.5 text-center text-footnote text-muted-foreground">
              {message}
            </AlertDialog.Description>
            <button
              type="button"
              disabled={busy}
              onClick={onConfirm}
              className="flex h-14 w-full items-center justify-center text-title-3 text-destructive transition-colors active:bg-foreground/12 active:duration-0 disabled:opacity-40"
            >
              {action}
            </button>
          </div>
          <AlertDialog.Close className="flex h-14 w-full items-center justify-center rounded-[14px] bg-card text-title-3 font-semibold text-accent-blue transition-colors active:bg-foreground/12 active:duration-0">
            Cancel
          </AlertDialog.Close>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

/**
 * A time as a row: the label, then the time in a Control Fill pill at the right, as iOS shows a date picker's
 * value. A native time input, so iOS opens its wheel. Saves when it settles (on blur), not on every turn.
 */
export function PhoneTimeRow({
  title,
  value,
  onCommit,
  disabled,
}: {
  title: string
  value: string
  onCommit: (value: string) => void
  disabled?: boolean
}) {
  const [draft, setDraft] = useState(value)
  const [shown, setShown] = useState(value)
  if (shown !== value) {
    setShown(value)
    setDraft(value)
  }
  const commit = () => {
    if (/^\d{2}:\d{2}$/.test(draft) && draft !== value) onCommit(draft)
    else setDraft(value)
  }
  return (
    <li className="group flex items-stretch pl-4">
      <span className={rowLine}>
        <span className="min-w-0 flex-1 truncate text-body">{title}</span>
        <input
          type="time"
          aria-label={title}
          value={draft}
          disabled={disabled}
          className="h-9 shrink-0 rounded-lg bg-control-fill px-2.5 text-body text-foreground tabular-nums outline-none [&::-webkit-calendar-picker-indicator]:hidden"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={blurOnEnter}
        />
      </span>
    </li>
  )
}

/**
 * A whole number as a row: the label, then the number at the right on the numeric keypad. Empty is allowed when
 * `emptyLabel` says what it means ("No limit"). Saves on blur; a value out of range goes back to the saved one.
 */
export function PhoneNumberRow({
  title,
  subtitle,
  value,
  min,
  max,
  emptyLabel,
  onCommit,
  disabled,
}: {
  title: string
  subtitle?: ReactNode
  value: number | null
  min: number
  max: number
  emptyLabel?: string
  onCommit: (value: number | null) => void
  disabled?: boolean
}) {
  const saved = value === null ? '' : String(value)
  const [draft, setDraft] = useState(saved)
  const [shown, setShown] = useState(saved)
  if (shown !== saved) {
    setShown(saved)
    setDraft(saved)
  }
  const commit = () => {
    const text = draft.trim()
    const next = text === '' ? null : Number(text)
    const valid = next === null ? emptyLabel !== undefined : Number.isInteger(next) && next >= min && next <= max
    if (!valid) setDraft(saved)
    else if (next !== value) onCommit(next)
  }
  return (
    <li className="group flex items-stretch pl-4">
      <span className={rowLine}>
        <RowText title={title} subtitle={subtitle} />
        <input
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          enterKeyHint="done"
          aria-label={title}
          value={draft}
          placeholder={emptyLabel}
          disabled={disabled}
          className="h-9 w-28 shrink-0 bg-transparent text-right text-body text-muted-foreground tabular-nums outline-none placeholder:text-faint focus:text-foreground"
          onChange={(event) => setDraft(event.target.value.replace(/\D/g, ''))}
          onBlur={commit}
          onKeyDown={blurOnEnter}
        />
      </span>
    </li>
  )
}

/** Enter saves by leaving the field, so the change is committed once, on blur. */
function blurOnEnter(event: KeyboardEvent<HTMLInputElement>) {
  if (event.key !== 'Enter') return
  event.preventDefault()
  event.currentTarget.blur()
}

/** A long value to read and copy (an address, a secret): monospace, wrapping, with Copy beside it. */
export function PhoneCopyRow({ title, value, onCopy }: { title: string; value: string; onCopy: () => void }) {
  return (
    <li className="group flex items-stretch pl-4">
      <span className={cn(rowLine, 'items-start')}>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-footnote text-muted-foreground">{title}</span>
          <span className="font-mono text-subhead break-all text-foreground select-all">{value}</span>
        </span>
        <button
          type="button"
          onClick={onCopy}
          aria-label={`Copy ${title.toLowerCase()}`}
          className="-my-1 shrink-0 rounded-full px-3 py-2 text-body text-accent-blue transition-colors active:bg-foreground/12 active:duration-0"
        >
          Copy
        </button>
      </span>
    </li>
  )
}
