import { afterEach, beforeEach, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyDisplayPrefs, PREF_KEYS, readPrefs, usePrefs } from './prefs'

const root = document.documentElement

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  localStorage.clear()
  root.classList.remove('dark')
  delete root.dataset.contrast
  delete root.dataset.font
  delete root.dataset.textSize
})

test('unset or unknown values fall back to the defaults', () => {
  localStorage.setItem(PREF_KEYS.theme, 'purple')
  expect(readPrefs()).toEqual({
    theme: 'system',
    contrast: 'default',
    font: 'default',
    textSize: 'default',
    steps: 'default',
    midTurn: 'queue',
    sendKey: 'enter',
    defaultApproval: 'ask',
  })
})

test('a new chat’s permissions keep the key ChatProvider always used, so an earlier choice carries over', () => {
  localStorage.setItem('agent-desk.approval-mode', 'full')
  expect(readPrefs().defaultApproval).toBe('full')
})

test('setting a pref stores it for this browser', () => {
  usePrefs.getState().set('sendKey', 'mod-enter')
  expect(usePrefs.getState().sendKey).toBe('mod-enter')
  expect(localStorage.getItem(PREF_KEYS.sendKey)).toBe('mod-enter')
  usePrefs.getState().set('sendKey', 'enter')
})

test('display prefs become attributes on <html>, and defaults leave none behind', () => {
  applyDisplayPrefs({ theme: 'dark', contrast: 'strong', font: 'system', textSize: 'large' })
  expect(root.classList.contains('dark')).toBe(true)
  expect(root.dataset.contrast).toBe('more')
  expect(root.dataset.font).toBe('system')
  expect(root.dataset.textSize).toBe('large')

  applyDisplayPrefs({ theme: 'light', contrast: 'default', font: 'default', textSize: 'default' })
  expect(root.classList.contains('dark')).toBe(false)
  expect(root.dataset.contrast).toBeUndefined()
  expect(root.dataset.font).toBeUndefined()
  expect(root.dataset.textSize).toBeUndefined()
})

test('every pinned font is read back, set before the first paint, and has its own stacks', () => {
  const web = join(import.meta.dir, '../..')
  const html = readFileSync(join(web, 'index.html'), 'utf8')
  const css = readFileSync(join(web, 'src/index.css'), 'utf8')
  for (const font of ['google', 'inter', 'system'] as const) {
    localStorage.setItem(PREF_KEYS.font, font)
    expect(readPrefs().font).toBe(font)
    applyDisplayPrefs(readPrefs())
    expect(root.dataset.font).toBe(font)
    expect(html).toContain(`font === '${font}'`)
    const block = css.split(`html[data-font='${font}'] {`)[1]?.split('\n}')[0] ?? ''
    expect(block).toContain('--family-ui:')
    expect(block).toContain('--family-code:')
  }
})

test('Inter is sized to Google Sans in every subset, and draws `->` as typed', () => {
  const src = join(import.meta.dir, '..')
  const faces = readFileSync(join(src, 'inter.css'), 'utf8').split('@font-face').slice(1)
  expect(faces.length).toBeGreaterThan(0)
  for (const face of faces) {
    expect(face).toContain("font-family: 'Inter Variable'")
    expect(face).toContain('size-adjust: 93%')
  }
  const block = readFileSync(join(src, 'index.css'), 'utf8').split("html[data-font='inter'] {")[1]?.split('\n}')[0]
  expect(block).toContain("'Inter Variable'")
  expect(block).toContain("font-feature-settings: 'calt' 0")
})
