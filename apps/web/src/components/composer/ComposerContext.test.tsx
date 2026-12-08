import { afterEach, expect, test } from 'bun:test'
import { cleanup, render, screen } from '@testing-library/react'
import { ComposerContext, ProjectLabel } from './ComposerContext'
import { BranchLabel } from './ProjectPicker'

afterEach(() => {
  cleanup()
})

test('a thread shows its project as plain text, with the full path on hover', () => {
  render(
    <ComposerContext notice={null}>
      <ProjectLabel name="AgentOne" path="/Users/me/AgentOne" />
    </ComposerContext>,
  )
  const name = screen.getByText('AgentOne')
  expect(name.closest('button')).toBeNull()
  expect(name.parentElement?.className).toContain('text-[13px]')
  expect(name.closest('[title]')?.getAttribute('title')).toBe('/Users/me/AgentOne')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('the branch on the context line uses the compact size', () => {
  render(<BranchLabel branch="main" />)
  const branch = screen.getByText('main')
  expect(branch.parentElement?.className).toContain('text-[13px]')
  expect(branch.parentElement?.className).toContain('font-mono')
})

test('the line keeps its height with nothing in it, so the card does not move', () => {
  render(<ComposerContext notice={null} />)
  const line = document.querySelector('[data-slot="composer-context"]')
  expect(line).toBeTruthy()
  expect(line!.className).toContain('min-h-7')
  expect(line!.className).toContain('pb-1.5')
})

test('a notice sits after the project as an alert, truncated with the full text on hover', () => {
  const text = 'Could not send your message. The host went offline while the request was in flight.'
  render(
    <ComposerContext notice={text}>
      <ProjectLabel name="AgentOne" />
    </ComposerContext>,
  )
  const alert = screen.getByRole('alert')
  expect(alert.textContent).toBe(text)
  expect(alert.getAttribute('title')).toBe(text)
  expect(alert.className).toContain('truncate')
  const line = document.querySelector('[data-slot="composer-context"]')!
  expect(line.className).toContain('flex-wrap')
  expect(line.lastElementChild).toBe(alert)
})
