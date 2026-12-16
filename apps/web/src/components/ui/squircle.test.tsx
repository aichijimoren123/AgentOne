import { afterEach, expect, test } from 'bun:test'
import { cleanup, render } from '@testing-library/react'
import { Squircle } from './squircle'

afterEach(() => {
  cleanup()
})

test('a squircle surface keeps its own data-slot and applies native CSS radius and corner-squircle', () => {
  const { container } = render(
    <Squircle
      data-slot="dropdown-surface"
      radius="--radius-popover"
      edge={{ token: '--border' }}
      shadow="--shadow-popover"
    >
      Menu
    </Squircle>,
  )
  const surface = container.firstElementChild as HTMLElement
  expect(surface.getAttribute('data-slot')).toBe('dropdown-surface')
  expect(surface.style.borderRadius).toBe('var(--radius-popover)')
  expect(surface.className).toContain('relative')
  expect(surface.className).toContain('corner-squircle')
  expect(surface.style.clipPath).toBe('')
})

test('per-corner radii fall back corner by corner', () => {
  const { container } = render(
    <Squircle radius={20} corners={{ bottomLeft: 0, bottomRight: 0 }}>
      Sheet
    </Squircle>,
  )
  const surface = container.firstElementChild as HTMLElement
  expect(surface.style.borderTopLeftRadius).toBe('20px')
  expect(surface.style.borderBottomRightRadius).toBe('0px')
})
