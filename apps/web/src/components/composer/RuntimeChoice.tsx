import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Sheet } from '@/components/common/Sheet'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useMediaQuery } from '@/hooks/use-media-query'
import { newChatRuntime, runtimeName, useRuntimes } from '@/state/runtimes'
import type { RuntimeId } from '@/types'
import { PhoneRow } from './PhoneRow'
import { contextChip } from './context-chip'
import { runtimeIcons } from './runtime-icons'

const DESCRIPTIONS: Record<RuntimeId, string> = {
  pi: 'Everything here: schedules, background tasks, Side Chat, plugins.',
  codex: 'The Codex on this machine, with its own account, models and settings.',
}

/**
 * Before a new chat's first message: which agent it runs on (docs/plan/codex-runtime.md). Shown only on a host
 * that has more than pi, since there is nothing to choose otherwise. A menu on desktop, a picker sheet on phones.
 */
export function RuntimeChoice() {
  const runtimes = useRuntimes((state) => state.runtimes)
  const value = useRuntimes(newChatRuntime)
  const choose = useRuntimes((state) => state.choose)
  const isPhone = useMediaQuery('(max-width: 767px)')
  const [open, setOpen] = useState(false)
  const available = runtimes.filter((item) => item.available)
  if (available.length < 2) return null

  const label = `Agent: ${runtimeName(value)}`
  const Icon = runtimeIcons[value]
  const face = (
    <>
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">{runtimeName(value)}</span>
      <ChevronDown className="size-3.5 shrink-0 opacity-60" aria-hidden="true" />
    </>
  )

  if (isPhone) {
    return (
      <>
        <button
          type="button"
          aria-label={label}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={contextChip}
          onClick={() => setOpen(true)}
        >
          {face}
        </button>
        <Sheet open={open} onOpenChange={setOpen} title="Agent">
          <ul aria-label="Agent" className="px-sheet-list py-1">
            {available.map((item) => (
              <PhoneRow
                key={item.id}
                icon={runtimeIcons[item.id]}
                title={runtimeName(item.id)}
                selected={item.id === value}
                onClick={() => {
                  setOpen(false)
                  choose(item.id)
                }}
              />
            ))}
          </ul>
        </Sheet>
      </>
    )
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger render={<button type="button" aria-label={label} title={label} className={contextChip} />}>
        {face}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuRadioGroup value={value}>
          {available.map((item) => {
            const RowIcon = runtimeIcons[item.id]
            return (
              <DropdownMenuRadioItem
                key={item.id}
                value={item.id}
                closeOnClick
                onClick={() => choose(item.id)}
                className="items-start gap-2.5 py-2"
              >
                <RowIcon className="mt-0.5 text-foreground/70" aria-hidden="true" />
                <span className="flex min-w-0 flex-col">
                  <span>{runtimeName(item.id)}</span>
                  <span className="text-[12px] text-muted-foreground">{DESCRIPTIONS[item.id]}</span>
                </span>
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
