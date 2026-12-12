import { expect, test } from 'bun:test'
import { edgeConfig, shadowConfig, tokenColor } from './squircle'

const tokens: Record<string, string> = {
  '--foreground': '#0A0A0C',
  '--border': 'rgb(10 10 12 / 0.085)',
  '--shadow-card': '0 1px 2px rgb(10 10 12 / 0.04), 0 4px 12px -6px rgb(10 10 12 / 0.08)',
  '--shadow-none': 'none',
}
const read = (name: string) => tokens[name] ?? ''

test('token colors read as a hex and an opacity, whether written as hex or rgb()', () => {
  expect(tokenColor('#0A0A0C')).toEqual({ hex: '#0a0a0c', opacity: 1 })
  expect(tokenColor('#fff')).toEqual({ hex: '#ffffff', opacity: 1 })
  expect(tokenColor('rgb(237 237 239 / 0.1)')).toEqual({ hex: '#ededef', opacity: 0.1 })
  expect(tokenColor('')).toBeNull()
})

test('an edge is a token drawn inside, or the ink at an alpha drawn outside like a ring', () => {
  expect(edgeConfig({ token: '--border' }, read)).toEqual({ width: 1, color: '#0a0a0c', opacity: 0.085 })
  expect(edgeConfig({ ink: 0.14, outside: true }, read)).toEqual({ width: 1, color: '#0a0a0c', opacity: 0.14 })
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
