import { useCallback, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type Ref } from 'react'
import { parseBoxShadow, parseColor, type BorderConfig, type EffectsConfig, type ShadowConfig } from '@lisse/core'
import { useSmoothCorners } from '@lisse/react'

/**
 * Smooth (continuous, "squircle") corners for the composers only (DESIGN.md → Shapes → Continuous corners).
 * Lisse (github.com/JaceThings/Lisse) clips the element to Figma's smoothed corner and draws its edge and shadow
 * as SVG that follows the same curve, because `clip-path` cuts off a CSS `border`, `box-shadow` and `ring`. So a
 * surface that uses this hook does not paint those itself: it names them here, as tokens (`--hairline-composer`,
 * `--shadow-composer`), and they are re-read whenever the theme or contrast changes on `<html>`.
 *
 * Lisse ships a patch (`patches/@lisse/core@0.7.3.patch`): it measured a resized element one frame late, so the
 * composer's card grew before its `clip-path` did and the bottom line flashed off on every wrap. Keep it applied
 * when upgrading, and `squircle.build.test.ts` will say so if it is not.
 *
 * The production build rewrites the tokens (`#0a0a0c16`); `squircle.build.test.ts` checks that every token a
 * surface names still parses after it. Keep the element's `rounded-*` class: it is the shape before the first measure.
 */

/**
 * A hairline token (`--border`, `--hairline-popover`), drawn inside the edge like a CSS border, or outside it like
 * a ring (`outside`). Never a color or an alpha: those live in index.css, per theme and contrast.
 */
export type SquircleEdge = { token: string; width?: number; outside?: boolean }

/** A radius token from index.css (`--radius-popover`), read at runtime so the tokens stay the one source. */
export type RadiusToken = `--radius-${string}`

export type SquircleOptions = {
  /** A radius token, or px for a radius that comes from geometry rather than the scale (half a pill's height). */
  radius: number | RadiusToken
  /** Px taken off the radius: a surface nested inside another, concentric with it (the composer's card, 6px in). */
  inset?: number
  /** Apple's continuous corner by default (0.65 on Figma's curve). */
  smoothing?: number
  edge?: SquircleEdge | null
  /** A shadow token such as `--shadow-composer`. */
  shadow?: string | null
  /** Per-corner radii where they differ from `radius` (a bottom sheet: round on top, square below). */
  corners?: Partial<Record<Corner, number | RadiusToken>>
}

type Corner = 'topLeft' | 'topRight' | 'bottomRight' | 'bottomLeft'

export const SQUIRCLE_SMOOTHING = 0.65

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-contrast'] })
  return () => observer.disconnect()
}

/** Changes whenever the tokens may have: the theme class or the contrast attribute on `<html>`. */
function themeKey() {
  const root = document.documentElement
  return `${root.className}|${root.getAttribute('data-contrast') ?? ''}`
}

function readToken(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

/**
 * Hex colors as `rgb(r g b / a)`. Lisse's parsers read computed colors, but the production CSS minifier writes the
 * tokens as hex, alpha included (`rgb(10 10 12 / 0.085)` becomes `#0a0a0c16`), so every token goes through this.
 */
export function hexToRgb(value: string): string {
  return value.replace(/#([0-9a-f]{3,8})\b/gi, (match, hex: string) => {
    if (![3, 4, 6, 8].includes(hex.length)) return match
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join('') : hex
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16))
    const a = full.length === 8 ? Math.round((parseInt(full.slice(6, 8), 16) / 255) * 1000) / 1000 : 1
    return `rgb(${r} ${g} ${b} / ${a})`
  })
}

/** A token's color as Lisse takes it: a hex and an opacity. `null` when the token is unset or unreadable. */
export function tokenColor(value: string): { hex: string; opacity: number } | null {
  if (!value) return null
  try {
    return parseColor(hexToRgb(value)) ?? null
  } catch {
    return null
  }
}

export function edgeConfig(edge: SquircleEdge, read: (name: string) => string = readToken): BorderConfig | null {
  const color = tokenColor(read(edge.token))
  if (!color) return null
  return { width: edge.width ?? 1, color: color.hex, opacity: color.opacity }
}

export function shadowConfig(token: string, read: (name: string) => string = readToken): ShadowConfig[] | null {
  const value = read(token)
  if (!value || value === 'none') return null
  const parsed = parseBoxShadow(hexToRgb(value)).shadow
  return parsed && parsed.length > 0 ? parsed : null
}

/**
 * Returns a callback ref for the surface. Lisse attaches when the element mounts and lets go when it unmounts,
 * so a surface that only renders on one layout (the desktop composer) still gets its corners after a resize.
 */
/** A radius in px: a token's value (minus `inset`), or the number as given. */
export function resolveRadius(
  radius: number | RadiusToken,
  inset = 0,
  read: (name: string) => string = readToken,
): number {
  const px = typeof radius === 'number' ? radius : parseFloat(read(radius))
  return Number.isFinite(px) ? Math.max(0, px - inset) : 0
}

/** The CSS for the same radius, for the shape before the first measure. */
export function radiusCss(radius: number | RadiusToken, inset = 0): string {
  if (typeof radius === 'number') return `${Math.max(0, radius - inset)}px`
  return inset ? `calc(var(${radius}) - ${inset}px)` : `var(${radius})`
}

export function useSquircle<T extends HTMLElement>(options: SquircleOptions): (node: T | null) => void {
  const [element, setElement] = useState<T | null>(null)
  const ref = useMemo(() => ({ current: element }), [element])
  // Lisse marks the element `data-slot="smooth-corners"`; ours (`composer-frame`, which the dock measures) wins.
  const slot = useRef<string | null>(null)
  const attach = useCallback((node: T | null) => {
    if (node) slot.current = node.getAttribute('data-slot')
    setElement(node)
  }, [])
  const theme = useSyncExternalStore(subscribe, themeKey, () => '')
  const { smoothing = SQUIRCLE_SMOOTHING, edge = null, shadow = null, corners, inset = 0 } = options
  // Radius tokens do not change with the theme or contrast, so they are read once per token.
  const radius = useMemo(() => resolveRadius(options.radius, inset), [options.radius, inset])
  const edgeKey = edge ? JSON.stringify(edge) : ''

  const effects = useMemo<EffectsConfig | undefined>(() => {
    if (typeof document === 'undefined') return undefined
    const next: EffectsConfig = {}
    const border = edge ? edgeConfig(edge) : null
    if (border) {
      if (edge?.outside) next.outerBorder = border
      else next.innerBorder = border
    }
    const lift = shadow ? shadowConfig(shadow) : null
    if (lift) next.shadow = lift
    return next
    // `theme` is the signal that the tokens behind `edge` and `shadow` may have changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edgeKey, shadow, theme])

  const shape = corners
    ? {
        topLeft: { radius: corners.topLeft === undefined ? radius : resolveRadius(corners.topLeft, inset), smoothing },
        topRight: {
          radius: corners.topRight === undefined ? radius : resolveRadius(corners.topRight, inset),
          smoothing,
        },
        bottomRight: {
          radius: corners.bottomRight === undefined ? radius : resolveRadius(corners.bottomRight, inset),
          smoothing,
        },
        bottomLeft: {
          radius: corners.bottomLeft === undefined ? radius : resolveRadius(corners.bottomLeft, inset),
          smoothing,
        },
      }
    : { radius, smoothing }
  useSmoothCorners(ref, shape, { autoEffects: false, effects })
  useLayoutEffect(() => {
    if (!element) return
    if (slot.current === null) element.removeAttribute('data-slot')
    else element.setAttribute('data-slot', slot.current)
  }, [element])
  return attach
}

/** Points a ref the caller passed (a function or an object) at `node`, for a surface that also needs its own. */
export function assignRef<T>(ref: Ref<T> | undefined, node: T | null) {
  if (typeof ref === 'function') ref(node)
  else if (ref) (ref as { current: T | null }).current = node
}
