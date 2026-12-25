import { afterEach, expect, test } from 'bun:test'
import { cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import { applyDisplayPrefs, readPrefs, usePrefs } from '@/state/prefs'
import { AppearanceSection } from './AppearanceSection'
import { GeneralSection } from './GeneralSection'
import { matchesQuery, useSettingsSections } from './settings-sections'

afterEach(() => {
  cleanup()
  localStorage.clear()
  usePrefs.setState(readPrefs())
  applyDisplayPrefs(readPrefs())
})

test('General sets the permissions new chats start with, and how the composer sends', () => {
  render(<GeneralSection />)
  expect(screen.getByRole('heading', { name: 'Global Permissions' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Input Box' })).toBeTruthy()

  const preset = screen.getByRole('radiogroup', { name: 'Permission preset' })
  expect(preset.querySelector('[aria-checked="true"]')?.textContent).toBe('Ask')
  fireEvent.click(screen.getByRole('radio', { name: 'Full access' }))
  expect(usePrefs.getState().defaultApproval).toBe('full')
  expect(localStorage.getItem('agent-desk.approval-mode')).toBe('full')

  fireEvent.click(screen.getByRole('radio', { name: 'Send Immediately' }))
  expect(usePrefs.getState().midTurn).toBe('steer')
  fireEvent.click(screen.getByRole('radio', { name: /Enter$/, checked: false }))
  expect(usePrefs.getState().sendKey).toBe('mod-enter')
})

test('Appearance applies at once: theme, contrast, font, and text size land on <html>', () => {
  render(<AppearanceSection />)
  const group = (name: string) => within(screen.getByRole('radiogroup', { name }))
  fireEvent.click(group('Theme').getByRole('radio', { name: 'Dark' }))
  fireEvent.click(group('Contrast').getByRole('radio', { name: 'Strong' }))
  fireEvent.click(group('Font').getByRole('radio', { name: 'System' }))
  fireEvent.click(group('Text size').getByRole('radio', { name: 'Large' }))
  fireEvent.click(group('Conversation steps').getByRole('radio', { name: 'Verbose' }))
  // main.tsx subscribes the same way in the app.
  applyDisplayPrefs(usePrefs.getState())
  const root = document.documentElement
  expect(root.classList.contains('dark')).toBe(true)
  expect(root.dataset.contrast).toBe('more')
  expect(root.dataset.font).toBe('system')
  expect(root.dataset.textSize).toBe('large')
  expect(usePrefs.getState().steps).toBe('verbose')
})

test('Font offers Inter beside Google Sans and System', () => {
  render(<AppearanceSection />)
  const font = within(screen.getByRole('radiogroup', { name: 'Font' }))
  expect(font.getAllByRole('radio').map((option) => option.textContent)).toEqual([
    'Default',
    'Google Sans',
    'Inter',
    'System',
  ])
  fireEvent.click(font.getByRole('radio', { name: 'Inter' }))
  expect(usePrefs.getState().font).toBe('inter')
  expect(localStorage.getItem('agent-desk.font')).toBe('inter')
})

test('the segmented control moves its choice with the arrow keys', () => {
  render(<AppearanceSection />)
  const steps = screen.getByRole('radiogroup', { name: 'Conversation steps' })
  fireEvent.keyDown(steps, { key: 'ArrowRight' })
  expect(usePrefs.getState().steps).toBe('verbose')
  fireEvent.keyDown(steps, { key: 'ArrowRight' })
  expect(usePrefs.getState().steps).toBe('default')
})

test('Activity and Background updates are left out of the list and the search, but a link still opens them', () => {
  const terminals = { hub: false, terminals: [], current: null } as unknown as TerminalContextValue
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(TerminalContext.Provider, { value: terminals }, children)

  const { result } = renderHook(() => useSettingsSections('background'), { wrapper })
  const ids = result.current.sections.map((item) => item.id)
  expect(ids).not.toContain('background')
  expect(ids).not.toContain('activity')
  expect(result.current.sections.filter((item) => matchesQuery(item, 'webhooks'))).toEqual([])
  expect(result.current.chosen?.id).toBe('background')

  const activity = renderHook(() => useSettingsSections('activity'), { wrapper })
  expect(activity.result.current.chosen?.id).toBe('activity')
})
