import { useState } from 'react'
import { ImagePlus, Search } from 'lucide-react'
import { BottomSheet } from '@/components/common/BottomSheet'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { cn } from '@/lib/utils'
import { filterSlashItems, groupSlashItems, type SlashItem } from './slash-commands'

type CommandSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: SlashItem[]
  loading: boolean
  /** Why images cannot be attached right now, or null when they can. */
  attachDisabledReason: string | null
  onAttach: () => void
  onChoose: (item: SlashItem) => void
}

/** The phone version of "+": attach images, or pick a command, from a sheet with search. */
export function CommandSheet({
  open,
  onOpenChange,
  items,
  loading,
  attachDisabledReason,
  onAttach,
  onChoose,
}: CommandSheetProps) {
  const [query, setQuery] = useState('')
  // "Attach images" has its own row at the top of the sheet.
  const groups = groupSlashItems(
    filterSlashItems(
      items.filter((item) => item.id !== 'images'),
      query,
    ),
  )

  function close() {
    onOpenChange(false)
    setQuery('')
  }

  return (
    <BottomSheet
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next)
        if (!next) setQuery('')
      }}
      title="Add to message"
      header={
        <InputGroup className="h-10 border-transparent bg-surface-subtle">
          <InputGroupAddon className="pl-3">
            <Search />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={query}
            placeholder="Search commands"
            aria-label="Search commands"
            className="[&::-webkit-search-cancel-button]:hidden"
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
      }
    >
      {query.trim() ? null : (
        <SheetRow
          icon={ImagePlus}
          label="Attach images"
          description={attachDisabledReason ?? 'Photos or screenshots'}
          disabled={attachDisabledReason !== null}
          onClick={() => {
            close()
            onAttach()
          }}
        />
      )}

      {groups.map((group) => (
        <section key={group.label} aria-label={group.label}>
          <h3 className="sticky top-0 z-1 bg-card px-3 pt-3 pb-1.5 text-[11.5px] font-medium text-muted-foreground">
            {group.label}
          </h3>
          <ul>
            {group.items.map((item) => (
              <li key={item.id}>
                <SheetRow
                  icon={item.icon}
                  label={item.group === 'Commands' ? item.label : `/${item.trigger}`}
                  hint={item.hint}
                  description={item.disabledReason ?? item.description}
                  disabled={Boolean(item.disabledReason)}
                  onClick={() => {
                    close()
                    onChoose(item)
                  }}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}

      {groups.length === 0 ? (
        <p className="px-3 py-8 text-center text-[13px] text-muted-foreground">
          {loading ? 'Loading commands…' : `No commands match “${query.trim()}”.`}
        </p>
      ) : null}
    </BottomSheet>
  )
}

function SheetRow({
  icon: Icon,
  label,
  hint,
  description,
  disabled,
  onClick,
}: {
  icon: SlashItem['icon']
  label: string
  hint?: string | null
  description: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex min-h-13 w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors active:duration-0 active:bg-foreground/12',
        disabled ? 'opacity-45' : undefined,
      )}
    >
      <Icon className="size-[18px] shrink-0 text-foreground/70" aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline gap-1.5 text-[15px]">
          <span className="truncate">{label}</span>
          {hint ? <span className="shrink-0 font-mono text-[12px] text-muted-foreground">{hint}</span> : null}
        </span>
        <span className="truncate text-[13px] text-muted-foreground">{description}</span>
      </span>
    </button>
  )
}
