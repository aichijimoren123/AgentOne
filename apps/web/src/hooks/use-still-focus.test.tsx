import { afterEach, expect, spyOn, test } from 'bun:test'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useStillFocus } from './use-still-focus'

afterEach(cleanup)

function Field() {
  return <textarea aria-label="Message" {...useStillFocus()} />
}

function setup() {
  render(<Field />)
  const field = screen.getByLabelText('Message') as HTMLTextAreaElement
  const focus = spyOn(field, 'focus')
  /** False when the browser's own focus was prevented. */
  const touch = (to = { clientX: 20, clientY: 20 }) => {
    fireEvent.touchStart(field, { touches: [{ clientX: 20, clientY: 20 }] })
    return fireEvent.touchEnd(field, { touches: [], changedTouches: [to] })
  }
  return { field, focus, touch }
}

test('a tap on an open message focuses it without letting the browser scroll the page', () => {
  const { field, focus, touch } = setup()
  expect(touch()).toBe(false)
  expect(focus).toHaveBeenCalledTimes(1)
  expect(focus).toHaveBeenCalledWith({ preventScroll: true })
  expect(document.activeElement).toBe(field)
})

test('once it has focus, a tap is the browser’s, so it can move the caret', () => {
  const { field, focus, touch } = setup()
  field.focus()
  focus.mockClear()
  expect(touch()).toBe(true)
  expect(focus).not.toHaveBeenCalled()
})

test('scrolling a long draft does not focus it', () => {
  const { focus, touch } = setup()
  expect(touch({ clientX: 20, clientY: 60 })).toBe(true)
  expect(focus).not.toHaveBeenCalled()
})

test('a long press is left to the browser', () => {
  const { focus, field } = setup()
  const now = spyOn(performance, 'now')
  try {
    now.mockReturnValue(1000)
    fireEvent.touchStart(field, { touches: [{ clientX: 20, clientY: 20 }] })
    now.mockReturnValue(1600)
    expect(fireEvent.touchEnd(field, { touches: [], changedTouches: [{ clientX: 20, clientY: 20 }] })).toBe(true)
  } finally {
    now.mockRestore()
  }
  expect(focus).not.toHaveBeenCalled()
})
