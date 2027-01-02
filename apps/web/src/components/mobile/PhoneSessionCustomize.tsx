import { useState, type ReactNode } from 'react'
import { ArrowDownWideNarrow, Check, ChevronsUpDown, Clock, Folder, Layers, type LucideIcon } from 'lucide-react'
import { useChat } from '@/state/chat-context'
import { PhoneSwitchTrack } from './phone-controls'
import type { PhoneSessionPrefs } from './phone-session-prefs'
import { Sheet } from '@/components/common/Sheet'
import { isPhoneGroupBy, type PhoneGroupBy } from './session-list-view'

type PhoneSessionCustomizeProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  prefs: PhoneSessionPrefs
  onChange: (partial: Partial<PhoneSessionPrefs>) => void
}

const GROUP_OPTIONS: { id: PhoneGroupBy; label: string; hint?: string }[] = [
  { id: 'status', label: 'Status', hint: 'Working first' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'date', label: 'Date', hint: 'Today, last 7 days, last 30 days' },
  { id: 'none', label: 'None' },
]

const SORT_OPTIONS = [{ id: 'updated', label: 'Recently updated' }]

/** Bottom sheet for the only list options the session data can back: group, sort, and row details. */
export function PhoneSessionCustomize({ open, onOpenChange, prefs, onChange }: PhoneSessionCustomizeProps) {
  const { native } = useChat()
  const groupLabel = GROUP_OPTIONS.find((option) => option.id === prefs.groupBy)?.label ?? 'Status'
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Customize">
      <Section label="Grouping">
        <ChoiceRow
          icon={Layers}
          label="Group by"
          valueLabel={groupLabel}
          value={prefs.groupBy}
          options={GROUP_OPTIONS}
          onChange={(id) => {
            if (isPhoneGroupBy(id)) onChange({ groupBy: id })
          }}
        />
        <ChoiceRow
          icon={ArrowDownWideNarrow}
          label="Sort"
          valueLabel="Recently updated"
          value="updated"
          options={SORT_OPTIONS}
          onChange={() => {}}
        />
      </Section>
      <Section label="Show">
        <ToggleRow
          icon={Folder}
          label="Workspace"
          checked={prefs.showWorkspace}
          onChange={(showWorkspace) => onChange({ showWorkspace })}
        />
        <ToggleRow
          icon={Clock}
          label="Updated time"
          checked={prefs.showUpdated}
          onChange={(showUpdated) => onChange({ showUpdated })}
        />
      </Section>
      {native?.hidden ? (
        <button
          type="button"
          onClick={native.restore}
          className="min-h-14 w-full px-sheet text-left text-body text-accent-blue"
        >
          Restore hidden chats ({native.hidden})
        </button>
      ) : null}
    </Sheet>
  )
}

function Section({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section className="pb-2" aria-labelledby={`phone-customize-${label}`}>
      <h3 id={`phone-customize-${label}`} className="px-sheet pt-4 pb-1 text-subhead font-normal text-muted-foreground">
        {label}
      </h3>
      {children}
    </section>
  )
}

function ChoiceRow({
  icon: Icon,
  label,
  valueLabel,
  value,
  options,
  onChange,
}: {
  icon: LucideIcon
  label: string
  valueLabel: string
  value: string
  options: { id: string; label: string; hint?: string }[]
  onChange: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <div className="border-b border-border-subtle">
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-14 w-full items-center gap-3 px-sheet text-left"
        onClick={() => setOpen((current) => !current)}
      >
        <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 flex-1 text-body text-foreground">{label}</span>
        <span className="text-subhead text-muted-foreground">{valueLabel}</span>
        <ChevronsUpDown className="size-4 shrink-0 text-faint" aria-hidden="true" />
      </button>
      {open ? (
        <div role="radiogroup" aria-label={label} className="px-[calc(var(--sheet-inset)-8px)] pb-2">
          {options.map((option) => {
            const selected = option.id === value
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  onChange(option.id)
                  setOpen(false)
                }}
                className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left transition-colors active:bg-foreground/12 active:duration-0"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-body text-foreground">{option.label}</span>
                  {option.hint ? (
                    <span className="block text-footnote text-muted-foreground">{option.hint}</span>
                  ) : null}
                </span>
                {selected ? <Check className="size-4 shrink-0 text-accent-blue" aria-hidden="true" /> : null}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}

function ToggleRow({
  icon: Icon,
  label,
  checked,
  onChange,
}: {
  icon: LucideIcon
  label: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="flex min-h-14 w-full items-center gap-3 border-b border-border-subtle px-sheet text-left"
    >
      <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 text-body text-foreground">{label}</span>
      <PhoneSwitchTrack checked={checked} />
    </button>
  )
}
