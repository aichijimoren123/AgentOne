import { useCallback, type ComponentProps, type CSSProperties } from 'react'
import { assignRef, useSquircle, type SquircleOptions } from '@/lib/squircle'
import { cn } from '@/lib/utils'

type SquircleProps = ComponentProps<'div'> & SquircleOptions

/**
 * A `div` with continuous corners, its edge and its lift drawn along them (lib/squircle.ts). Lisse draws the edge
 * and the shadow as a sibling of the element, inside its parent, so put this *inside* whatever animates (a popup
 * that zooms and fades, a sheet that slides): the drawing then moves with it. The parent must not clip
 * (`overflow-hidden`), or the shadow is cut at its box.
 *
 * Its `border-radius` (the radius given) is the shape before the first measure.
 */
export function Squircle({ radius, smoothing, edge, shadow, corners, className, style, ref, ...props }: SquircleProps) {
  const squircle = useSquircle<HTMLDivElement>({ radius, smoothing, edge, shadow, corners })
  const setRefs = useCallback(
    (node: HTMLDivElement | null) => {
      squircle(node)
      assignRef(ref, node)
    },
    [squircle, ref],
  )
  const fallback: CSSProperties = corners
    ? {
        borderTopLeftRadius: corners.topLeft ?? radius,
        borderTopRightRadius: corners.topRight ?? radius,
        borderBottomRightRadius: corners.bottomRight ?? radius,
        borderBottomLeftRadius: corners.bottomLeft ?? radius,
      }
    : { borderRadius: radius }
  return <div ref={setRefs} className={cn('relative', className)} style={{ ...fallback, ...style }} {...props} />
}
