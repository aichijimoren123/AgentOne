import type { CSSProperties, Ref } from 'react'

/**
 * Continuous ("squircle") corners via native CSS `corner-shape: squircle` (DESIGN.md → Shapes → Continuous corners).
 * Browsers that support `corner-shape` render smooth superellipse corners natively with standard CSS borders and
 * shadows; others fall back cleanly to standard `border-radius` with zero JS measurement, `clip-path`, or SVG overlays.
 */

/** A hairline token (`--border`, `--hairline-composer`), drawn as a CSS border or an outside ring (`outside`). */
export type SquircleEdge = { token: string; width?: number; outside?: boolean }

/** A radius token from index.css (`--radius-composer`), referenced as a CSS custom property. */
export type RadiusToken = `--radius-${string}`

export type SquircleOptions = {
  /** A radius token, or px for a radius that comes from geometry rather than the scale (half a pill's height). */
  radius: number | RadiusToken
  /** Px taken off the radius: a surface nested inside another, concentric with it. */
  inset?: number
  /** `0` keeps standard circular corners (for a capsule); anything else requests `corner-shape: squircle`. */
  smoothing?: number
  edge?: SquircleEdge | null
  /** A shadow token such as `--shadow-composer`. */
  shadow?: string | null
  /** Per-corner radii where they differ from `radius` (a bottom sheet: round on top, square below). */
  corners?: Partial<Record<Corner, number | RadiusToken>>
}

export type SquircleCSSProperties = CSSProperties & {
  cornerShape?: 'squircle' | 'round'
}

type Corner = 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft'

function readToken(name: string) {
  return typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/** A radius in px: a token's value (minus `inset`), or the number as given. */
export function resolveRadius(
  radius: number | RadiusToken,
  inset = 0,
  read: (name: string) => string = readToken,
): number {
  const px = typeof radius === 'number' ? radius : parseFloat(read(radius))
  return Number.isFinite(px) ? Math.max(0, px - inset) : 0
}

/** The CSS length for a radius token or pixel value, minus any concentric `inset`. */
export function radiusCss(radius: number | RadiusToken, inset = 0): string {
  if (typeof radius === 'number') return `${Math.max(0, radius - inset)}px`
  return inset ? `calc(var(${radius}) - ${inset}px)` : `var(${radius})`
}

/** Pure CSS properties for a continuous-corner surface: radius, `corner-shape`, optional edge and shadow tokens. */
export function squircleStyle(options: SquircleOptions): SquircleCSSProperties {
  const { radius, inset = 0, smoothing, edge = null, shadow = null, corners } = options
  const corner = (value: SquircleOptions['radius'] | undefined) => radiusCss(value ?? radius, inset)
  const style: SquircleCSSProperties = corners
    ? {
        borderTopLeftRadius: corner(corners.topLeft),
        borderTopRightRadius: corner(corners.topRight),
        borderBottomRightRadius: corner(corners.bottomRight),
        borderBottomLeftRadius: corner(corners.bottomLeft),
      }
    : { borderRadius: radiusCss(radius, inset) }

  style.cornerShape = smoothing === 0 ? 'round' : 'squircle'

  const shadows: string[] = []
  if (edge) {
    const width = edge.width ?? 1
    if (edge.outside) shadows.push(`0 0 0 ${width}px var(${edge.token})`)
    else style.border = `${width}px solid var(${edge.token})`
  }
  if (shadow) shadows.push(`var(${shadow})`)
  if (shadows.length > 0) style.boxShadow = shadows.join(', ')

  return style
}

/** Points a ref the caller passed (a function or an object) at `node`. */
export function assignRef<T>(ref: Ref<T> | undefined, node: T | null) {
  if (typeof ref === 'function') ref(node)
  else if (ref) (ref as { current: T | null }).current = node
}
