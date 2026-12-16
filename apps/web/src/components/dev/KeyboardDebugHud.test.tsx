import { afterEach, expect, test } from 'bun:test'
import { cleanup, render, waitFor } from '@testing-library/react'
import { KeyboardDebugHud } from './KeyboardDebugHud'
import { keyboardDebugEnabled } from './keyboard-debug'

afterEach(() => {
  cleanup()
  window.localStorage.removeItem('kbdebug')
})

test('?kbdebug turns the HUD on and remembers it; ?kbdebug=0 turns it off', () => {
  expect(keyboardDebugEnabled('')).toBe(false)
  expect(keyboardDebugEnabled('?kbdebug')).toBe(true)
  expect(keyboardDebugEnabled('')).toBe(true)
  expect(keyboardDebugEnabled('?kbdebug=0')).toBe(false)
  expect(keyboardDebugEnabled('')).toBe(false)
})

test('the HUD shows the viewport numbers the composer positions itself by', async () => {
  const { container } = render(<KeyboardDebugHud />)
  await waitFor(() => expect(container.querySelector('[data-kbdebug]')?.textContent).toContain('inset'))
  expect(container.querySelector('[data-kbdebug]')?.textContent).toContain(`ih ${window.innerHeight}`)
})
