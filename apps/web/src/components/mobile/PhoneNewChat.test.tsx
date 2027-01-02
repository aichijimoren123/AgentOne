import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useComposerDrafts } from '@/state/composer-draft-store'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { PhoneNewChat } from './PhoneNewChat'
import { ARRIVED_MS } from './page-slide'

const realMatchMedia = window.matchMedia
const realAnimate = Element.prototype.animate
const realViewport = window.visualViewport
const realWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
const realAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent')

type Move = { element: Element; from: string; to: string; animation: { onfinish: (() => void) | null } }
let moves: Move[] = []
let keyboard: (height: number) => void
let reduced = false

/** A phone with a layout: pages have a width, so they slide. */
beforeEach(() => {
  moves = []
  reduced = false
  window.history.pushState(null, '', '/#/w/p1')
  window.matchMedia = ((query: string) => ({
    matches: query.includes('max-width: 767px') || (reduced && query.includes('prefers-reduced-motion')),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 400 })
  Element.prototype.animate = function (this: Element, frames: unknown) {
    const list = frames as { transform: string }[]
    const animation = { onfinish: null, cancel: () => {} }
    if (Array.isArray(frames)) moves.push({ element: this, from: list[0].transform, to: list[1].transform, animation })
    return animation as unknown as Animation
  }
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 })
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
  keyboard = (height) => {
    viewport.height = 800 - height
    viewport.dispatchEvent(new Event('resize'))
  }
})

afterEach(async () => {
  cleanup()
  await wait(20)
  window.matchMedia = realMatchMedia
  Element.prototype.animate = realAnimate
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: realViewport })
  if (realWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', realWidth)
  else Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
  if (realAgent) Object.defineProperty(navigator, 'userAgent', realAgent)
  else Reflect.deleteProperty(navigator, 'userAgent')
  useComposerDrafts.getState().resetAll()
  window.history.pushState(null, '', '/')
})

function wait(ms: number) {
  return act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))
}

function List() {
  const [open, setOpen] = useState(false)
  return (
    <div data-phone-screen="sessions">
      <div data-phone-list-behind="" />
      <PhoneNewChat
        open={open}
        onOpenChange={setOpen}
        search={{
          label: 'Search sessions',
          query: '',
          onChange: () => {},
          inset: 0,
          searchOpen: false,
          onSearchOpenChange: () => {},
        }}
      />
    </div>
  )
}

function renderList() {
  const chat = {
    projects: [],
    newChatProject: null,
    sessions: [],
    activeSessionId: null,
    activeSession: null,
    messages: [],
    models: [],
    allModels: [],
    model: null,
    thinkingLevel: 'off',
    approvalMode: 'ask',
    startNewChat: () => {},
  } as unknown as ChatContextValue
  render(
    <TooltipProvider>
      <ChatContext.Provider value={chat}>
        <List />
      </ChatContext.Provider>
    </TooltipProvider>,
  )
}

const page = () => document.querySelector<HTMLElement>('[data-phone-new-chat-page]')!
const isOpen = () => document.querySelector('[data-phone-new-chat]')!.getAttribute('data-phone-new-chat') === 'open'
const field = () => page().querySelector<HTMLTextAreaElement>('textarea[name="message"]')!
const tapRow = () => fireEvent.click(page().querySelector('[data-new-chat-bar]')!)
const tapBack = () => fireEvent.click(screen.getByRole('button', { name: 'Close composer' }))
const moveOf = (element: Element) => moves.filter((move) => move.element === element).map(({ from, to }) => [from, to])

test('New Chat slides in from the right over its list, and the message takes focus once it has arrived', async () => {
  renderList()
  tapRow()
  expect(isOpen()).toBe(true)
  expect(moveOf(page())).toEqual([['translateX(400px)', 'translateX(0px)']])
  // The list goes a quarter of the way, and a picture of the row goes with it.
  expect(moveOf(document.querySelector('[data-phone-list-behind]')!)).toEqual([
    ['translateX(0px)', 'translateX(-100px)'],
  ])
  const row = moves.find(
    (move) => !page().contains(move.element) && move.element.hasAttribute('data-phone-new-chat-dock'),
  )
  expect([row?.from, row?.to]).toEqual(['translateX(0px)', 'translateX(-100px)'])
  expect(row?.element.getAttribute('aria-hidden')).toBe('true')

  await wait(ARRIVED_MS / 2)
  expect(document.activeElement).not.toBe(field())
  await wait(ARRIVED_MS / 2 + 30)
  expect(document.activeElement).toBe(field())

  // At rest the picture is gone.
  act(() => moves[0].animation.onfinish?.())
  expect(row?.element.isConnected).toBe(false)
})

test('Back puts the keyboard away before the page slides out', async () => {
  renderList()
  tapRow()
  await wait(ARRIVED_MS + 30)
  act(() => moves[0].animation.onfinish?.())
  keyboard(300)
  moves = []

  tapBack()
  expect(document.activeElement).not.toBe(field())
  expect(isOpen()).toBe(true)
  expect(moves).toEqual([])
  keyboard(0)
  await wait(60)
  expect(isOpen()).toBe(false)
  // A picture of the page leaves to the right; the real composer is the list's row again and comes back with it.
  const leaving = moves.find((move) => move.element !== page() && move.element.hasAttribute('data-phone-new-chat-page'))
  expect(leaving?.to).toBe('translateX(400px)')
  expect(moveOf(page())).toEqual([['translateX(-100px)', 'translateX(0px)']])
})

test('a keyboard that never reports back does not keep the page', async () => {
  renderList()
  tapRow()
  await wait(ARRIVED_MS + 30)
  keyboard(300)
  tapBack()
  await wait(330)
  expect(isOpen()).toBe(false)
})

test('Back before the page has arrived leaves the message alone', async () => {
  renderList()
  tapRow()
  tapBack()
  expect(isOpen()).toBe(false)
  await wait(ARRIVED_MS + 30)
  expect(document.activeElement).not.toBe(field())
})

test('on iOS too the message takes focus only once the page has arrived', async () => {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2)',
  })
  renderList()
  tapRow()
  expect(moveOf(page())).toHaveLength(1)
  expect(document.activeElement).not.toBe(field())
  await wait(ARRIVED_MS + 30)
  expect(document.activeElement).toBe(field())
})

test('with Reduce Motion nothing slides and the message has focus at once', () => {
  reduced = true
  renderList()
  tapRow()
  expect(moves).toEqual([])
  expect(document.activeElement).toBe(field())
})
