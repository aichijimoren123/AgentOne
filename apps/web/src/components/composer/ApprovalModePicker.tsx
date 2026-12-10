import { useEffect, useState, type RefObject } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import { BottomSheet } from '@/components/common/BottomSheet'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/utils'
import type { ApprovalMode } from '@/types'
import { APPROVAL_MODE_OPTIONS } from './approval-modes'
import { pickerClass } from './toolbar-styles'

type ApprovalModePickerProps = {
  value: ApprovalMode
  onChange: (mode: ApprovalMode) => void | Promise<void>
  returnFocus?: RefObject<HTMLElement | null>
  /** Bump to open the picker from elsewhere (e.g. `/permissions`). */
  openRequest?: number
}

export function ApprovalModePicker({ value, onChange, returnFocus, openRequest }: ApprovalModePickerProps) {
  const [open, setOpen] = useState(false)
  const [lastRequest, setLastRequest] = useState(openRequest)
  const isPhone = useMediaQuery('(max-width: 767px)')

  if (openRequest !== lastRequest) {
    setLastRequest(openRequest)
    if (openRequest) setOpen(true)
  }

  useEffect(() => {
    setOpen(false)
  }, [isPhone])

  const current = APPROVAL_MODE_OPTIONS.find((item) => item.value === value) ?? APPROVAL_MODE_OPTIONS[0]
  const CurrentIcon = current.icon

  const pillClasses = cn(
    pickerClass,
    current.caution &&
      'bg-warning-subtle text-destructive ring-1 ring-inset ring-destructive/20 hover:bg-destructive-subtle hover:text-destructive aria-expanded:bg-destructive-subtle aria-expanded:text-destructive',
  )
  const label = (
    <>
      <CurrentIcon className="size-3.5 shrink-0" aria-hidden="true" />
      <span>{current.pillLabel}</span>
      <ChevronDown className="size-3.5 shrink-0 opacity-75" aria-hidden="true" />
    </>
  )

  if (isPhone) {
    return (
      <>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label={`Permissions: ${current.title}`}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className={pillClasses}
        >
          {label}
        </Button>
        <ApprovalModeSheet open={open} onOpenChange={setOpen} value={value} onChange={onChange} />
      </>
    )
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={`Permissions: ${current.title}`}
            className={pillClasses}
          />
        }
      >
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} finalFocus={returnFocus} className="w-[340px]">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2.5 pt-1.5 pb-1 text-[12px] font-normal text-muted-foreground">
            How should actions be approved?
          </DropdownMenuLabel>
          {APPROVAL_MODE_OPTIONS.map((option) => {
            const Icon = option.icon
            const selected = option.value === value
            return (
              <DropdownMenuItem
                key={option.value}
                onClick={() => void onChange(option.value)}
                className={cn(
                  'flex items-center gap-3 px-2.5 py-2',
                  option.caution
                    ? 'text-destructive focus:bg-destructive-subtle focus:text-destructive focus:**:text-destructive'
                    : undefined,
                )}
              >
                <Icon className={cn('size-4 shrink-0', option.caution ? 'text-destructive' : 'text-foreground/70')} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span
                    className={cn(
                      'text-[13px] font-medium leading-tight',
                      option.caution ? 'text-destructive' : 'text-foreground',
                    )}
                  >
                    {option.title}
                  </span>
                  <span
                    className={cn(
                      'text-[12px] leading-snug',
                      option.caution ? 'text-destructive/85' : 'text-muted-foreground',
                    )}
                  >
                    {option.description}
                  </span>
                </span>
                <span className="flex size-4 shrink-0 items-center justify-center">
                  {selected ? (
                    <Check className={cn('size-3.5', option.caution ? 'text-destructive' : 'text-foreground')} />
                  ) : null}
                </span>
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The phone's permissions sheet: the three modes with their descriptions, a check on the current one. On a phone
 * it opens from the chat page's More menu and from `/permissions`; the composer has no permissions control there.
 */
export function ApprovalModeSheet({
  open,
  onOpenChange,
  value,
  onChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  value: ApprovalMode
  onChange: (mode: ApprovalMode) => void | Promise<void>
}) {
  return (
    <BottomSheet open={open} onOpenChange={onOpenChange} title="Permissions">
      <ul className="space-y-1 py-1">
        {APPROVAL_MODE_OPTIONS.map((option) => {
          const Icon = option.icon
          const selected = option.value === value
          return (
            <li key={option.value}>
              <button
                type="button"
                onClick={() => {
                  onOpenChange(false)
                  void onChange(option.value)
                }}
                className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors active:duration-0 active:bg-foreground/12"
              >
                <Icon
                  className={cn('size-[18px] shrink-0', option.caution ? 'text-destructive' : 'text-foreground/70')}
                  aria-hidden="true"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn('text-body', option.caution ? 'text-destructive' : 'text-foreground')}>
                    {option.title}
                  </span>
                  <span className={cn('text-footnote text-muted-foreground')}>{option.description}</span>
                </span>
                {selected ? (
                  <Check
                    className={cn('size-4 shrink-0', option.caution ? 'text-destructive' : 'text-foreground')}
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
    </BottomSheet>
  )
}
