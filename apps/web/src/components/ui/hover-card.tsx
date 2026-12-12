import { PreviewCard as PreviewCardPrimitive } from '@base-ui/react/preview-card'
import { POPOVER_RADIUS } from '@/lib/squircle'
import { cn } from '@/lib/utils'
import { Squircle } from './squircle'

function HoverCard({ ...props }: PreviewCardPrimitive.Root.Props) {
  return <PreviewCardPrimitive.Root data-slot="hover-card" {...props} />
}

function HoverCardTrigger({ ...props }: PreviewCardPrimitive.Trigger.Props) {
  return <PreviewCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} />
}

function HoverCardContent({
  className,
  surfaceClassName,
  children,
  side = 'bottom',
  sideOffset = 4,
  align = 'center',
  alignOffset = 4,
  ...props
}: PreviewCardPrimitive.Popup.Props & {
  /** Padding and the like for the surface inside the popup; `className` sizes and places the popup. */
  surfaceClassName?: string
} & Pick<PreviewCardPrimitive.Positioner.Props, 'align' | 'alignOffset' | 'side' | 'sideOffset'>) {
  return (
    <PreviewCardPrimitive.Portal data-slot="hover-card-portal">
      <PreviewCardPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        className="isolate z-50"
      >
        {/* The popup moves; the surface inside it has the continuous corners (components/ui/squircle.tsx). */}
        <PreviewCardPrimitive.Popup
          data-slot="hover-card-content"
          className={cn(
            'relative z-50 w-64 origin-(--transform-origin) text-[13px] text-popover-foreground outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=inline-end]:slide-in-from-left-2 data-[side=inline-start]:slide-in-from-right-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
            className,
          )}
          {...props}
        >
          <Squircle
            radius={POPOVER_RADIUS}
            edge={{ ink: 0.1, outside: true }}
            shadow="--shadow-popover"
            className={cn('bg-popover p-1.5', surfaceClassName)}
          >
            {children}
          </Squircle>
        </PreviewCardPrimitive.Popup>
      </PreviewCardPrimitive.Positioner>
    </PreviewCardPrimitive.Portal>
  )
}

export { HoverCard, HoverCardTrigger, HoverCardContent }
