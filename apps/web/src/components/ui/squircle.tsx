import { useCallback, type ComponentProps, type CSSProperties } from 'react'
import { assignRef, radiusCss, useSquircle, type SquircleOptions } from '@/lib/squircle'
import { cn } from '@/lib/utils'

type SquircleProps = ComponentProps<'div'> & SquircleOptions

/**
 * A `div` with continuous corners, its edge and its lift drawn along them (lib/squircle.ts). Lisse draws the edge
 * and the shadow as a sibling of the element, inside its parent, so put this *inside* whatever animates (a popup
 * that zooms and fades, a sheet that slides): the drawing then moves with it. The parent must not clip
 * (`overflow-hidden`), or the shadow is cut at its box.
 *
 * Its `border-radius` (the same token, as CSS) is the shape before the first measure.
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
  const squircle = useSquircle<HTMLDivElement>({ radius, inset, smoothing, edge, shadow, corners })
  const setRefs = useCallback(
    (node: HTMLDivElement | null) => {
      squircle(node)
      assignRef(ref, node)
    },
    [squircle, ref],
  )
  const corner = (value: SquircleOptions['radius'] | undefined) => radiusCss(value ?? radius, inset)
  const fallback: CSSProperties = corners
    ? {
        borderTopLeftRadius: corner(corners.topLeft),
        borderTopRightRadius: corner(corners.topRight),
        borderBottomRightRadius: corner(corners.bottomRight),
        borderBottomLeftRadius: corner(corners.bottomLeft),
      }
    : { borderRadius: radiusCss(radius, inset) }
  return <div ref={setRefs} className={cn('relative', className)} style={{ ...fallback, ...style }} {...props} />
}
