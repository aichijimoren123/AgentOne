import type { ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

type IconButtonProps = Omit<ComponentProps<typeof Button>, 'size' | 'variant'> & {
  /** Accessible name, also shown as the tooltip. */
  label: string
  tooltipSide?: ComponentProps<typeof TooltipContent>['side']
}

/** Small ghost icon button with a tooltip, used in headers and toolbars. */
export function IconButton({ label, tooltipSide = 'bottom', className, children, ...props }: IconButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            className={cn('text-muted-foreground hover:bg-black/5 hover:text-foreground', className)}
            {...props}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={tooltipSide}>{label}</TooltipContent>
    </Tooltip>
  )
}
