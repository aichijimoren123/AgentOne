import { expect, test } from 'bun:test'
import { describeNode } from './test-setup'

/*
 * A failing `expect` on a DOM node prints the node's HTML, not the whole happy-dom window behind it (test-setup.ts).
 * Before, one such message was hundreds of megabytes and took seconds to build, which timed tests out on CI.
 */

function failureMessage(received: unknown) {
  try {
    expect(received).toBeNull()
  } catch (error) {
    return String((error as Error).message)
  }
  throw new Error('expected the assertion to fail')
}

test('a failing expect on an element prints its HTML, briefly', () => {
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'dialog')
  dialog.innerHTML = '<p>Changes</p>'
  document.body.append(dialog)
  const message = failureMessage(dialog)
  expect(message).toContain('<div role="dialog"><p>Changes</p></div>')
  expect(message.length).toBeLessThan(2000)
  dialog.remove()
})

test('a long element is cut at 600 characters, and other nodes print by name', () => {
  const long = document.createElement('p')
  long.textContent = 'x'.repeat(5000)
  expect(describeNode(long)).toEndWith('… (5007 chars)')
  expect(describeNode(long).length).toBeLessThan(700)
  expect(describeNode(document)).toBe('#document')
  expect(describeNode(document.createTextNode('hello'))).toBe('#text "hello"')
})
