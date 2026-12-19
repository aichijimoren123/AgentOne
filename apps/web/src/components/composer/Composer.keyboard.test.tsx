import { afterEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { useComposerDrafts } from '@/state/composer-draft-store'
import type { Project, Session } from '@/types'
import { smallViewportHeight, SMALL_VIEWPORT_PROBE_ATTR } from '@/hooks/use-keyboard-inset'
import { Composer } from './Composer'

/**
 * iOS 27.2 with the keyboard up, as an iPhone reported it with `?kbdebug`:
 *   innerHeight 470  vv.height 411  vv.offsetTop 302   (the keyboard's accessory bar is the other 59px)
 * Safari there shrinks the layout viewport with the keyboard, and the page scrolls under it.
 */
const project: Project = {
  id: 'p1',
  name: 'App',
  slug: 'app',
  workspacePath: '/work/app',
  createdAt: 1,
  branch: 'main',
}

const session: Session = {
  id: 's1',
  projectId: 'p1',
  projectName: 'App',
  projectSlug: 'app',
  workspacePath: '/work/app',
  title: 'Fix the login',
  status: 'settled',
  createdAt: 1,
  updatedAt: 2,
  wakeEnabled: true,
  approvalMode: 'ask',
  lastWakeAt: null,
  runKind: null,
}

const realMatchMedia = window.matchMedia

function installPhone() {
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes('max-width: 767px') || query.includes('coarse') || query.includes('hover: none'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}

/** A visual viewport the test can move, and a layout viewport that can shrink with it (iOS 27.2). */
function installViewport() {
  const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 })
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
  return {
    /**
     * The small viewport (100svh) the probe measures. In the phone's screenshots it stayed 772 while the layout
     * viewport shrank to 470; a test DOM has no layout, so the probe reads whatever the fixture says.
     */
    small: (px: number) => {
      smallViewportHeight()
      const probe = document.querySelector<HTMLElement>(`[${SMALL_VIEWPORT_PROBE_ATTR}]`)!
      Object.defineProperty(probe, 'offsetHeight', { configurable: true, value: px })
    },
    /** Advanced to an exact state, the way the phone reported it. */
    set: async (innerHeight: number, height: number, offsetTop: number) => {
      await act(async () => {
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: innerHeight })
        viewport.height = height
        viewport.offsetTop = offsetTop
        viewport.dispatchEvent(new Event('resize'))
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
    },
    /** The keyboard going away the iOS 27.2 way: the visual viewport grows back. */
    keyboard: (px: number) => {
      viewport.height = window.innerHeight - px
      viewport.dispatchEvent(new Event('resize'))
    },
  }
}

function renderComposer(overrides: Partial<ChatContextValue> = {}) {
  installPhone()
  const sendMessage = mock(async () => {})
  const chat = {
    projects: [project],
    newChatProject: project,
    activeSessionId: 's1',
    activeSession: session,
    messages: [],
    isWorking: false,
    models: [{ id: 'm1', name: 'Model One', provider: 'p', images: true }],
    modelsLoaded: true,
    model: 'm1',
    setModel: () => {},
    thinkingLevel: 'off',
    setThinkingLevel: () => {},
    approvalMode: 'ask',
    setApprovalMode: async () => {},
    sendMessage,
    stop: async () => {},
    compact: async () => {},
    startNewChat: () => {},
    ...overrides,
  } as unknown as ChatContextValue
  const view = render(
    <TooltipProvider>
      <ChatContext.Provider value={chat}>
        <Composer />
      </ChatContext.Provider>
    </TooltipProvider>,
  )
  return { ...view, sendMessage }
}

afterEach(() => {
  cleanup()
  useComposerDrafts.getState().resetAll()
  window.matchMedia = realMatchMedia
  Reflect.deleteProperty(window, 'visualViewport')
  for (const node of document.querySelectorAll(`[${SMALL_VIEWPORT_PROBE_ATTR}]`)) node.remove()
})

function message() {
  return document.querySelector('textarea[name="message"]') as HTMLTextAreaElement
}

/** The lift the phone composer gives the card: `padding-bottom` on its wrapper, in px. */
function lift() {
  const wrapper = document.querySelector('[data-slot="composer"]')!.parentElement as HTMLElement
  return wrapper.style.paddingBottom ? Number.parseInt(wrapper.style.paddingBottom, 10) : 0
}

test('iOS 27.2 shrinks the layout viewport with the keyboard; the card still lifts by the accessory bar', async () => {
  const viewport = installViewport()
  renderComposer()
  // The card is open with the keyboard up (screenshot 1 and 2 are both that state).
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  fireEvent.change(message(), { target: { value: '拒绝' } })
  await viewport.set(772, 411, 0)
  // Safari at rest with the keyboard up (screenshot 2): 772 - 411.
  expect(lift()).toBe(361)
  viewport.small(772)
  await viewport.set(470, 411, 302)
  // Screenshot 1: the old formula gave -243 and the card sat under the keyboard's accessory bar. The layout
  // viewport ends at the keyboard now, so what it leaves uncovered is the lift.
  expect(lift()).toBe(59)
})

test('a shrunk layout viewport does not blur the message it is typing in', async () => {
  const viewport = installViewport()
  renderComposer()
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  expect(document.activeElement).toBe(message())
  viewport.small(772)
  await viewport.set(470, 411, 302)
  // The old watch read innerHeight - vv.height = 59, took it for a closed keyboard, and blurred the field:
  // the keyboard went away with it.
  expect(document.activeElement).toBe(message())
  expect(screen.getByRole('combobox', { name: 'Message' })).toBe(message())
})
