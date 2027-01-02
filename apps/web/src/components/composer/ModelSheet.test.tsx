import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useState } from 'react'
import type { ModelOption, ThinkingLevel } from '@/types'
import { ModelPicker } from './ModelPicker'

const helium = {
  id: 'p/helium',
  name: 'Helium',
  provider: 'p',
  images: true,
  thinkingLevels: ['low', 'medium', 'high', 'xhigh'],
} as unknown as ModelOption
const hydrogen = { id: 'p/hydrogen', name: 'Hydrogen', provider: 'p', images: true } as unknown as ModelOption

const realMatchMedia = window.matchMedia

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: query === '(max-width: 767px)',
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  })) as unknown as typeof window.matchMedia
  window.history.pushState(null, '', 'http://localhost:3000/')
})

afterEach(async () => {
  cleanup()
  window.matchMedia = realMatchMedia
  // The sheet unwinds its history entries a tick later.
  await new Promise((resolve) => setTimeout(resolve, 20))
})

function openSheet({ models = [helium, hydrogen], value = helium.id } = {}) {
  const onChange = mock<(id: string) => void>(() => {})
  const onLevel = mock<(level: ThinkingLevel) => void>(() => {})
  function Harness() {
    const [open, setOpen] = useState(false)
    const [level, setLevel] = useState<ThinkingLevel>('high')
    return (
      <ModelPicker
        models={models}
        value={value}
        onChange={onChange}
        approvalMode="ask"
        onApprovalModeChange={() => {}}
        thinkingLevel={level}
        onThinkingLevelChange={(next) => {
          onLevel(next)
          setLevel(next)
        }}
        open={open}
        onOpenChange={setOpen}
      />
    )
  }
  render(<Harness />)
  fireEvent.click(trigger())
  return { onChange, onLevel }
}

function trigger() {
  return document.querySelector('button[aria-label^="Model:"]') as HTMLButtonElement
}

function sheet() {
  return within(screen.getByRole('dialog'))
}

function effortRow() {
  return sheet().queryByRole('button', { name: /^Effort/ })
}

/** The browser's Back: happy-dom's history.back() neither moves nor fires popstate. */
function systemBackTo(state: Record<string, unknown> | null) {
  act(() => {
    window.history.replaceState(state, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state }))
  })
}

test('Effort is one row below the models, showing its value', () => {
  openSheet()
  expect(sheet().getByRole('heading', { name: 'Model' })).toBeTruthy()
  expect(sheet().queryByRole('radiogroup')).toBeNull()
  const row = effortRow()!
  expect(row.textContent).toBe('EffortHigh')
  const lastModel = sheet().getByRole('button', { name: /^Hydrogen/ })
  expect(lastModel.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

test('the row opens the levels on a second page; choosing one goes back with the new value', () => {
  const { onLevel, onChange } = openSheet()
  fireEvent.click(effortRow()!)
  expect(sheet().getByRole('heading', { name: 'Effort' })).toBeTruthy()
  const levels = within(sheet().getByRole('list', { name: 'Effort' })).getAllByRole('button')
  expect(levels.map((level) => level.getAttribute('aria-pressed'))).toEqual(['false', 'false', 'true', 'false'])
  expect(levels[3].textContent).toContain('Extra High')

  fireEvent.click(levels[0])
  expect(onLevel.mock.calls).toEqual([['low']])
  expect(onChange).not.toHaveBeenCalled()
  expect(sheet().getByRole('heading', { name: 'Model' })).toBeTruthy()
  expect(effortRow()!.textContent).toBe('EffortLow')
})

test('the system Back goes from Effort to the models, then closes the sheet', () => {
  openSheet()
  expect(window.history.state).toEqual({ modelSheet: 1 })
  fireEvent.click(effortRow()!)
  expect(window.history.state).toEqual({ modelSheet: 2 })
  systemBackTo({ modelSheet: 1 })
  expect(sheet().getByRole('heading', { name: 'Model' })).toBeTruthy()
  systemBackTo(null)
  expect(trigger().getAttribute('aria-expanded')).toBe('false')
})

test('the Back button returns to the models without changing the level', () => {
  const { onLevel } = openSheet()
  fireEvent.click(effortRow()!)
  fireEvent.click(sheet().getByRole('button', { name: 'Back' }))
  expect(sheet().getByRole('heading', { name: 'Model' })).toBeTruthy()
  expect(onLevel).not.toHaveBeenCalled()
})

test('choosing a model closes the sheet', () => {
  const { onChange } = openSheet()
  fireEvent.click(sheet().getByRole('button', { name: /^Hydrogen/ }))
  expect(onChange.mock.calls).toEqual([['p/hydrogen']])
  expect(trigger().getAttribute('aria-expanded')).toBe('false')
})

test('Permissions follows Effort; system Back returns to the models and then closes', () => {
  openSheet()
  const row = sheet().getByRole('button', { name: /^Permissions/ })
  expect(effortRow()!.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  fireEvent.click(row)
  expect(window.history.state).toEqual({ modelSheet: 2 })
  expect(sheet().getByRole('heading', { name: 'Permissions' })).toBeTruthy()
  systemBackTo({ modelSheet: 1 })
  expect(sheet().getByRole('heading', { name: 'Model' })).toBeTruthy()
  systemBackTo(null)
  expect(trigger().getAttribute('aria-expanded')).toBe('false')
})

test('a model that does not reason has no Effort row', () => {
  openSheet({ value: hydrogen.id })
  expect(sheet().getByRole('button', { name: /^Helium/ })).toBeTruthy()
  expect(effortRow()).toBeNull()
  expect(sheet().getByRole('button', { name: /^Permissions/ })).toBeTruthy()
})

test('Effort steps aside while a search is on', () => {
  const extra = [1, 2, 3, 4].map((n) => ({ ...hydrogen, id: `p/x${n}`, name: `Extra ${n}` }))
  openSheet({ models: [helium, hydrogen, ...extra] })
  expect(effortRow()).toBeTruthy()
  const search = sheet().getByRole('searchbox', { name: 'Search models' })
  fireEvent.change(search, { target: { value: 'hydro' } })
  expect(sheet().queryByRole('button', { name: /^Helium/ })).toBeNull()
  expect(effortRow()).toBeNull()
  expect(sheet().queryByRole('button', { name: /^Permissions/ })).toBeNull()
  fireEvent.change(search, { target: { value: '' } })
  expect(effortRow()).toBeTruthy()
})

test('the trigger names the effort at the model name’s size, and says nothing of it when it is off', () => {
  const model = { ...helium, thinkingLevels: ['off', 'low', 'high'] } as ModelOption
  const picker = (level: ThinkingLevel) => (
    <ModelPicker
      models={[model]}
      value={model.id}
      onChange={() => {}}
      thinkingLevel={level}
      onThinkingLevelChange={() => {}}
      open={false}
      onOpenChange={() => {}}
    />
  )
  const { rerender } = render(picker('high'))
  const button = screen.getByRole('button', { name: 'Model: Helium, effort High' })
  expect(button.className).toContain('font-normal')
  expect(screen.getByText('High').className).not.toContain('text-xs')

  rerender(picker('off'))
  expect(screen.queryByText('Off')).toBeNull()
  expect(button.textContent).toBe('Helium')
  expect(button.getAttribute('aria-label')).toBe('Model: Helium, effort Off')
})
