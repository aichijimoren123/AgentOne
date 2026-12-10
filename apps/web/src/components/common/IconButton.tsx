import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

type IconButtonProps = Omit<ComponentProps<typeof Button>, 'size' | 'variant'> & {
  /** Accessible name, also shown as the tooltip. */
  label: string
  /** Optional keyboard shortcut hint rendered quietly beside the tooltip label. */
  shortcut?: string
  tooltipSide?: ComponentProps<typeof TooltipContent>['side']
}

/** Small ghost icon button with a tooltip, used in headers and toolbars. */
export function IconButton({
  label,
  shortcut,
  tooltipSide = 'bottom',
  className,
  children,
  ...props
}: IconButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            className={cn(
              'text-muted-foreground hover:bg-surface-hover hover:text-foreground active:bg-surface-active active:duration-0 active:text-foreground aria-expanded:bg-surface-active aria-expanded:text-foreground aria-pressed:bg-surface-active aria-pressed:text-foreground',
              className,
            )}
            {...props}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={tooltipSide} className="gap-2">
        <span>{label}</span>
        {shortcut ? <kbd className="font-sans text-[11px] opacity-65">{shortcut}</kbd> : null}
      </TooltipContent>
    </Tooltip>
  )
}
