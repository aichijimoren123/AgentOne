import { afterEach, beforeEach, expect, test } from 'bun:test'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { EventsContext } from '@/state/events-context'
import type { VideoModels } from '@/types'
import { PhoneModels } from './PhoneModels'
import { VideoModel } from './ModelsSection'
import { PhoneSheetNavContext, type PhoneSheetNav } from './phone-sheet-nav'

/** Settings → Models → Video model: Automatic, or one of the models that take video. */

const models = [
  { id: 'gate/hydrogen', name: 'Gemini 4 Hydrogen', provider: 'gate' },
  { id: 'gate/flash', name: 'Gemini 3 Flash', provider: 'gate' },
]
let state: VideoModels
let saved: unknown[]
let backs = 0
const realFetch = globalThis.fetch

beforeEach(() => {
  state = { models, chosen: null, active: 'gate/hydrogen' }
  saved = []
  backs = 0
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const { id } = JSON.parse(String(init.body)) as { id: string | null }
      saved.push(id)
      state = { ...state, chosen: id, active: id ?? 'gate/hydrogen' }
    }
    return new Response(JSON.stringify(state), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
})

afterEach(() => {
  cleanup()
  globalThis.fetch = realFetch
})

const events = { subscribe: () => () => {} }

test('desktop: the button shows the model in use, and the menu saves a pick', async () => {
  render(
    <EventsContext.Provider value={events}>
      <VideoModel />
    </EventsContext.Provider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Video model: Automatic · Gemini 4 Hydrogen' }))
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Gemini 3 Flash' }))
  expect(await screen.findByRole('button', { name: 'Video model: Gemini 3 Flash' })).toBeTruthy()
  expect(saved).toEqual(['gate/flash'])
})

test('phone: a page of its own with a check on the choice; choosing saves and goes back', async () => {
  const nav = { push: () => {}, back: () => backs++ } as unknown as PhoneSheetNav
  render(
    <EventsContext.Provider value={events}>
      <PhoneSheetNavContext.Provider value={nav}>
        <PhoneModels subpath="video" />
      </PhoneSheetNavContext.Provider>
    </EventsContext.Provider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: /Gemini 3 Flash/ }))
  await waitFor(() => expect(backs).toBe(1))
  expect(saved).toEqual(['gate/flash'])
  expect(screen.getByRole('button', { name: /Gemini 3 Flash/ }).getAttribute('aria-pressed')).toBe('true')
})
