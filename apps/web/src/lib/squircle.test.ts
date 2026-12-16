import { expect, test } from 'bun:test'
import { radiusCss, resolveRadius, squircleStyle } from './squircle'

const tokens: Record<string, string> = {
  '--radius-composer': '20px',
}
const read = (name: string) => tokens[name] ?? ''

test('radii come from the radius tokens, a nested surface taking its inset off', () => {
  expect(resolveRadius('--radius-composer', 0, read)).toBe(20)
  expect(resolveRadius('--radius-composer', 6, read)).toBe(14)
  expect(resolveRadius(25, 0, read)).toBe(25)
  expect(resolveRadius('--radius-missing', 0, read)).toBe(0)
  expect(radiusCss('--radius-composer', 6)).toBe('calc(var(--radius-composer) - 6px)')
  expect(radiusCss('--radius-card')).toBe('var(--radius-card)')
  expect(radiusCss(24)).toBe('24px')
})

test('squircleStyle requests native CSS corner-shape: squircle by default and round when smoothing is 0', () => {
  expect(squircleStyle({ radius: '--radius-composer' })).toEqual({
    borderRadius: 'var(--radius-composer)',
    cornerShape: 'squircle',
  })
  expect(squircleStyle({ radius: 25, smoothing: 0 })).toEqual({
    borderRadius: '25px',
    cornerShape: 'round',
  })
})

test('an edge is a CSS border inside, or a hairline ring shadow outside', () => {
  expect(squircleStyle({ radius: 24, edge: { token: '--border' } })).toMatchObject({
    border: '1px solid var(--border)',
    cornerShape: 'squircle',
  })
  expect(squircleStyle({ radius: '--radius-composer', edge: { token: '--border-strong', outside: true } })).toEqual({
    borderRadius: 'var(--radius-composer)',
    cornerShape: 'squircle',
    boxShadow: '0 0 0 1px var(--border-strong)',
  })
})

test('an outside edge composes cleanly with a shadow token in box-shadow', () => {
  expect(
    squircleStyle({
      radius: '--radius-composer',
      edge: { token: '--hairline-composer', outside: true },
      shadow: '--shadow-composer',
    }),
  ).toEqual({
    borderRadius: 'var(--radius-composer)',
    cornerShape: 'squircle',
    boxShadow: '0 0 0 1px var(--hairline-composer), var(--shadow-composer)',
  })
})

test('per-corner radii map each corner individually with inset applied', () => {
  expect(squircleStyle({ radius: 20, inset: 4, corners: { bottomLeft: 0, bottomRight: 0 } })).toEqual({
    borderTopLeftRadius: '16px',
    borderTopRightRadius: '16px',
    borderBottomRightRadius: '0px',
    borderBottomLeftRadius: '0px',
    cornerShape: 'squircle',
  })
})
