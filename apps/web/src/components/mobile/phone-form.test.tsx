import { afterEach, expect, test } from 'bun:test'
import { cleanup, render } from '@testing-library/react'
import { PhoneGroup, PhoneNavRow } from './phone-form'

afterEach(cleanup)

test('a row’s hairline starts at the text and stops 16px short of the card’s trailing edge, like iOS', () => {
  render(
    <PhoneGroup label="Rows">
      <PhoneNavRow title="Models" onClick={() => {}} />
      <PhoneNavRow title="Account" onClick={() => {}} />
    </PhoneGroup>,
  )
  const row = document.querySelector('li button')!
  const line = row.lastElementChild as HTMLElement
  const lineClasses = line.className.split(/\s+/)
  expect(row.className.split(/\s+/)).toContain('pl-4')
  expect(lineClasses).toContain('border-b')
  // A margin, not padding: padding would sit inside the border and run the hairline into the corner.
  expect(lineClasses).toContain('mr-4')
  expect(lineClasses).not.toContain('pr-4')
})
