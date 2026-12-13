import { expect, test } from 'bun:test'
import { edgeConfig, radiusCss, resolveRadius, shadowConfig, tokenColor } from './squircle'

const tokens: Record<string, string> = {
  '--foreground': '#0A0A0C',
  '--border': 'rgb(10 10 12 / 0.085)',
  '--border-strong': 'rgb(10 10 12 / 0.14)',
  '--shadow-card': '0 1px 2px rgb(10 10 12 / 0.04), 0 4px 12px -6px rgb(10 10 12 / 0.08)',
  '--shadow-none': 'none',
  '--radius-composer': '20px',
}
const read = (name: string) => tokens[name] ?? ''

test('token colors read as a hex and an opacity, whether written as hex or rgb()', () => {
  expect(tokenColor('#0A0A0C')).toEqual({ hex: '#0a0a0c', opacity: 1 })
  expect(tokenColor('#fff')).toEqual({ hex: '#ffffff', opacity: 1 })
  expect(tokenColor('rgb(237 237 239 / 0.1)')).toEqual({ hex: '#ededef', opacity: 0.1 })
  expect(tokenColor('')).toBeNull()
})

test('the minified tokens of a production build read the same as the authored ones', () => {
  // The CSS minifier writes `rgb(10 10 12 / 0.085)` as `#0a0a0c16` and drops alpha into 4- and 8-digit hex.
  expect(tokenColor('#0a0a0c16')).toEqual({ hex: '#0a0a0c', opacity: 0.086 })
  expect(tokenColor('#0006')).toEqual({ hex: '#000000', opacity: 0.4 })
  expect(shadowConfig('--min', () => '0 2px 6px -1px #0a0a0c0d, 0 12px 28px -10px #0a0a0c1f')).toEqual([
    { offsetX: 0, offsetY: 2, blur: 6, spread: -1, color: '#0a0a0c', opacity: 0.051 },
    { offsetX: 0, offsetY: 12, blur: 28, spread: -10, color: '#0a0a0c', opacity: 0.122 },
  ])
  expect(edgeConfig({ token: '--border' }, () => '#ededef1a')).toEqual({ width: 1, color: '#ededef', opacity: 0.102 })
})

test('an edge is a token drawn inside, or a hairline token drawn outside like a ring', () => {
  expect(edgeConfig({ token: '--border' }, read)).toEqual({ width: 1, color: '#0a0a0c', opacity: 0.085 })
  expect(edgeConfig({ token: '--border-strong', outside: true }, read)).toEqual({
    width: 1,
    color: '#0a0a0c',
    opacity: 0.14,
  })
  expect(edgeConfig({ token: '--missing' }, read)).toBeNull()
})

test('a shadow token becomes its layers, and none is no shadow', () => {
  expect(shadowConfig('--shadow-card', read)).toEqual([
    { offsetX: 0, offsetY: 1, blur: 2, spread: 0, color: '#0a0a0c', opacity: 0.04 },
    { offsetX: 0, offsetY: 4, blur: 12, spread: -6, color: '#0a0a0c', opacity: 0.08 },
  ])
  expect(shadowConfig('--shadow-none', read)).toBeNull()
  expect(shadowConfig('--missing', read)).toBeNull()
})

test('radii come from the radius tokens, a nested surface taking its inset off', () => {
  expect(resolveRadius('--radius-composer', 0, read)).toBe(20)
  expect(resolveRadius('--radius-composer', 6, read)).toBe(14)
  expect(resolveRadius(25, 0, read)).toBe(25)
  expect(resolveRadius('--radius-missing', 0, read)).toBe(0)
  expect(radiusCss('--radius-composer', 6)).toBe('calc(var(--radius-composer) - 6px)')
  expect(radiusCss('--radius-card')).toBe('var(--radius-card)')
  expect(radiusCss(24)).toBe('24px')
})
