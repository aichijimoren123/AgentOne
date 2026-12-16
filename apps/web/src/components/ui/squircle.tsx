import type { ComponentProps } from 'react'
import { squircleStyle, type SquircleOptions } from '@/lib/squircle'
import { cn } from '@/lib/utils'

type SquircleProps = ComponentProps<'div'> & SquircleOptions

/**
 * A `div` with native CSS continuous corners (`corner-shape: squircle`), falling back cleanly to
 * standard `border-radius` on browsers that do not support `corner-shape` yet.
 */
export function Squircle({
  radius,
  inset,
  smoothing,
  edge,
  shadow,
  corners,
  className,
  style,
  ref,
  ...props
}: SquircleProps) {
  const computed = squircleStyle({ radius, inset, smoothing, edge, shadow, corners })
  return (
    <div
      ref={ref}
      className={cn('relative', smoothing === 0 ? undefined : 'corner-squircle', className)}
      style={{ ...computed, ...style }}
      {...props}
    />
  )
}
