import { afterEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { useComposerDrafts } from '@/state/composer-draft-store'
import { useProjects } from '@/state/projects-store'
import type { Project, Session } from '@/types'
import { Composer } from './Composer'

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

/** A phone: narrow and coarse, so the composer is the pill and nothing autofocuses it. */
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

/**
 * A visual viewport the test can move, the way the keyboard takes its height and gives it back. iOS reports
 * the keyboard as a shorter visual viewport and does not blur the field when it goes away.
 */
function installViewport() {
  const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 })
  Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
  return {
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

async function wait(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

afterEach(() => {
  cleanup()
  useComposerDrafts.getState().resetAll()
  window.matchMedia = realMatchMedia
  Reflect.deleteProperty(window, 'visualViewport')
})

function frame() {
  return document.querySelector('[data-phone-composer]') as HTMLElement
}

function message() {
  return document.querySelector('textarea[name="message"]') as HTMLTextAreaElement
}

test('in a thread the phone composer rests as one row: +, a stand-in for the message, and send', () => {
  renderComposer()
  expect(frame().dataset.expanded).toBe('false')
  expect(frame().getAttribute('data-slot')).toBe('composer-frame')
  // Shut, the radius is half the 50px pill: a real length, never rounded-full, so easing it cannot draw an ellipse.
  expect(frame().className).toContain('rounded-[25px]')
  expect(frame().className).not.toContain('rounded-full')
  expect(screen.getByRole('button', { name: 'Add photos, skills, and more' }).className).toContain('size-8')
  expect(screen.getByRole('button', { name: 'Send message' }).className).toContain('size-8')
  // Shut, the row's stand-in is the control; the real message stays mounted but out of reach.
  expect(screen.getByRole('button', { name: 'Follow up…' })).toBeTruthy()
  expect(message().getAttribute('aria-hidden')).toBe('true')
  expect(message().tabIndex).toBe(-1)
  const shut = [...frame().querySelectorAll('[inert]')]
  expect(shut.some((node) => node.textContent?.includes('Model One'))).toBe(true)
  // Permissions are a row in the model sheet, not a control on the composer.
  expect(screen.queryByRole('button', { name: /Permissions/ })).toBeNull()
})

test('the card is glass shut and open, over messages that fade out below it', () => {
  renderComposer()
  expect(frame().className).toContain('phone-composer-glass')
  expect(frame().className).not.toContain('bg-card')
  const fade = document.querySelector('[data-composer-fade]')
  expect(fade?.getAttribute('aria-hidden')).toBe('true')
  expect(fade?.className).toContain('pointer-events-none')
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  expect(frame().dataset.expanded).toBe('true')
  expect(frame().className).toContain('phone-composer-glass')
})

test('tapping the stand-in opens the card and focuses the message in the same tap; empty, it closes on blur', async () => {
  renderComposer()
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  expect(frame().dataset.expanded).toBe('true')
  expect(document.activeElement).toBe(message())
  expect(screen.getByRole('combobox', { name: 'Message' })).toBe(message())
  expect(screen.getByRole('button', { name: /^Model: Model One/ })).toBeTruthy()
  expect(frame().querySelector('[inert]')).toBeNull()
  // Open, 24px: concentric with the 32px circles 8px in.
  expect(frame().className).toContain('rounded-[24px]')

  act(() => message().blur())
  await wait(200)
  expect(frame().dataset.expanded).toBe('false')
})

test('a draft keeps the card open after focus leaves, and a press inside does not close it', async () => {
  renderComposer()
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  fireEvent.change(message(), { target: { value: 'Hello' } })
  act(() => message().blur())
  await wait(200)
  expect(frame().dataset.expanded).toBe('true')

  fireEvent.change(message(), { target: { value: '' } })
  act(() => message().focus())
  fireEvent.pointerDown(frame())
  act(() => message().blur())
  await wait(200)
  expect(frame().dataset.expanded).toBe('true')
})

test('putting the phone keyboard away lets the message go, so Back needs one tap and an empty card shuts', async () => {
  const { keyboard } = installViewport()
  renderComposer()
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  expect(document.activeElement).toBe(message())
  await wait(20)
  act(() => keyboard(320))
  await wait(20)
  // The keyboard's own dismiss key hides it without blurring the field: the message would keep focus, and the
  // next tap (Back) would only leave it.
  act(() => keyboard(0))
  await wait(20)
  expect(document.activeElement).not.toBe(message())
  await wait(200)
  expect(frame().dataset.expanded).toBe('false')
  expect(screen.getByRole('button', { name: 'Follow up…' })).toBeTruthy()
})

test('a tap outside closes the card; scrolling the messages, or the arrow to their end, keeps it and the keyboard', async () => {
  renderComposer()
  const outside = document.body.appendChild(document.createElement('div'))
  const arrow = document.body.appendChild(document.createElement('button'))
  arrow.dataset.slot = 'message-scroller-button'
  const at = (y: number) => ({ pointerId: 1, clientX: 100, clientY: y })
  try {
    fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
    expect(document.activeElement).toBe(message())

    // The browser takes the finger over to scroll and cancels the pointer.
    fireEvent.pointerDown(outside, at(200))
    fireEvent.pointerCancel(outside, at(180))
    // A drag on something that does not scroll ends in a pointerup, far from where it began.
    fireEvent.pointerDown(outside, at(200))
    fireEvent.pointerUp(outside, at(120))
    fireEvent.pointerDown(arrow, at(200))
    fireEvent.pointerUp(arrow, at(200))
    await wait(150)
    expect(document.activeElement).toBe(message())
    expect(frame().dataset.expanded).toBe('true')

    fireEvent.pointerDown(outside, at(200))
    fireEvent.pointerUp(outside, at(202))
    await wait(20)
    expect(document.activeElement).not.toBe(message())
    expect(frame().dataset.expanded).toBe('false')
  } finally {
    outside.remove()
    arrow.remove()
  }
})

test('a draft stays, unfocused, when the phone keyboard goes away', async () => {
  const { keyboard } = installViewport()
  renderComposer()
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  fireEvent.change(message(), { target: { value: 'keep this draft' } })
  await wait(20)
  act(() => keyboard(320))
  await wait(20)
  act(() => keyboard(0))
  await wait(20)
  expect(document.activeElement).not.toBe(message())
  await wait(200)
  expect(frame().dataset.expanded).toBe('true')
  expect(message().value).toBe('keep this draft')
})

test('a keyboard that never opened leaves focus alone', async () => {
  const { keyboard } = installViewport()
  renderComposer()
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  await wait(20)
  // The page scrolling under an open keyboard moves the visual viewport without the keyboard having gone.
  act(() => keyboard(0))
  await wait(20)
  expect(document.activeElement).toBe(message())
  expect(frame().dataset.expanded).toBe('true')
})

test('a new chat keeps the card open, with the project switcher showing', () => {
  renderComposer({ activeSessionId: null, activeSession: null } as Partial<ChatContextValue>)
  expect(frame().dataset.expanded).toBe('true')
  expect(screen.getByRole('combobox', { name: 'Message' }).getAttribute('placeholder')).toBe(
    'Ask, plan, or build something',
  )
  expect(screen.getByRole('button', { name: /App/ })).toBeTruthy()
})

test('/permissions opens the permission choices directly and applies the selection to the chat', async () => {
  const setApprovalMode = mock(async () => {})
  renderComposer({ setApprovalMode })
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  fireEvent.change(message(), { target: { value: '/permissions' } })
  fireEvent.keyDown(message(), { key: 'Enter' })
  const sheet = await screen.findByRole('dialog', { name: 'Permissions' })
  expect(message().value).toBe('')
  expect(within(sheet).getByRole('button', { name: 'Close' })).toBeTruthy()
  fireEvent.click(within(sheet).getByRole('button', { name: /Approve for me/ }))
  expect(setApprovalMode).toHaveBeenCalledWith('auto')
  const trigger = screen.getByRole('button', { name: /^Model:/, hidden: true })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(trigger)
  expect(screen.getByRole('dialog', { name: 'Model' })).toBeTruthy()
})

test('Full access puts a warning on the model button', () => {
  renderComposer({ approvalMode: 'full' } as Partial<ChatContextValue>)
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  expect(screen.getByRole('button', { name: /^Model: Model One/ }).getAttribute('aria-label')).toContain('Full access')
})

test('pressing the shut row does not open it, so a tap on its empty end cannot land on the model picker', () => {
  renderComposer()
  // The press begins on the row; only the stand-in's click opens the card.
  fireEvent.pointerDown(frame())
  expect(frame().dataset.expanded).toBe('false')
  const shut = [...frame().querySelectorAll('[inert]')]
  expect(shut.some((node) => node.textContent?.includes('Model One'))).toBe(true)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('the stand-in is one piece of text that goes from the row to the message, and the picker sits beside +', () => {
  renderComposer()
  const standIn = frame().querySelector('[data-composer-stand-in]') as HTMLElement
  expect(standIn.textContent).toBe('Follow up…')
  expect(standIn.getAttribute('aria-hidden')).toBe('true')
  const mover = standIn.parentElement as HTMLElement
  expect(mover.className).toContain('translate-x-9')
  // Shut, the message area lies over the row; it must not take the taps meant for + and send.
  expect(mover.closest('.pointer-events-none')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  expect(frame().querySelector('[data-composer-stand-in]')).toBe(standIn)
  expect(mover.className).not.toContain('translate-x-9')
  expect(mover.contains(message())).toBe(true)
  expect(mover.closest('.pointer-events-none')).toBeNull()

  const plus = screen.getByRole('button', { name: 'Add photos, skills, and more' })
  const model = screen.getByRole('button', { name: /^Model: Model One/ })
  const send = screen.getByRole('button', { name: 'Send message' })
  expect(plus.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(model.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(plus.querySelector('svg')?.getAttribute('stroke-width')).toBe('2')
  // One fill for both.
  expect(plus.className).toContain('bg-control-fill')
  expect(model.className.split(/\s+/)).toContain('bg-control-fill')
})

function queuedRow(id: string, content: string) {
  return {
    id,
    sessionId: 's1',
    role: 'user' as const,
    content,
    attachments: [],
    toolName: null,
    toolInput: null,
    toolStatus: null,
    status: 'pending' as const,
    queued: 'followUp' as const,
    createdAt: 3,
  }
}

test('a message sent while the agent works shows above the phone composer and can be taken back', async () => {
  // Queued rows are kept out of the transcript (they would split the live turn), so the Queued button
  // above the composer is where they show (docs/plan/lody-m1.md, L1). Its sheet deletes one with the
  // trash; the text is gone, not put back in the box.
  const withdrawQueued = mock(async () => 'also run the tests')
  renderComposer({
    activeSession: { ...session, status: 'working' },
    isWorking: true,
    messages: [queuedRow('q1', 'also run the tests')],
    withdrawQueued,
  } as Partial<ChatContextValue>)

  fireEvent.click(screen.getByRole('button', { name: 'Queued, 1 message' }))
  expect(screen.getByText('Queue')).toBeTruthy()
  expect(screen.getByText('also run the tests')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Delete “also run the tests”' }))
  await wait(0)
  expect(withdrawQueued).toHaveBeenCalledWith('q1')
  expect(message().value).toBe('')
  // Deleting does not close the sheet.
  expect(screen.getByText('Queue')).toBeTruthy()
})

test('the Queue sheet sends a waiting message now', async () => {
  const sendQueuedNow = mock(async () => {})
  renderComposer({
    activeSession: { ...session, status: 'working' },
    isWorking: true,
    messages: [queuedRow('q1', 'also run the tests')],
    sendQueuedNow,
  } as Partial<ChatContextValue>)

  fireEvent.click(screen.getByRole('button', { name: 'Queued, 1 message' }))
  fireEvent.click(screen.getByRole('button', { name: 'Send “also run the tests” now' }))
  await wait(0)
  expect(sendQueuedNow).toHaveBeenCalledWith('q1')
})

test('on a phone, Start in is a picker sheet of Body rows with a check, and Add Workspace browses folders', async () => {
  const other: Project = { ...project, id: 'p2', name: 'Site', workspacePath: '/work/site', branch: null }
  useProjects.setState({ projects: [project, other], newChatProject: project, folder: null })
  const realFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({ path: '/work', parent: '/', home: '/work', folders: ['app', 'site'], truncated: false }),
      {
        headers: { 'content-type': 'application/json' },
      },
    )) as unknown as typeof fetch
  try {
    const { sendMessage } = renderComposer({
      activeSessionId: null,
      activeSession: null,
      projects: [project, other],
    } as Partial<ChatContextValue>)
    fireEvent.change(message(), { target: { value: 'keep this draft' } })
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /App/ }))
    })
    const sheet = await screen.findByRole('dialog', { name: 'Start in' })
    // One row per project at the phone's sizes, a check on the one in use.
    const rows = within(within(sheet).getByRole('list', { name: 'Projects' })).getAllByRole('button')
    expect(rows.map((row) => row.textContent)).toEqual(['App', 'Site'])
    expect(rows[0]!.getAttribute('aria-pressed')).toBe('true')
    expect(rows[0]!.className).toContain('min-h-12')
    expect(rows[0]!.querySelector('.text-body')).toBeTruthy()
    // Two projects: no search field yet.
    expect(within(sheet).queryByRole('searchbox')).toBeNull()

    // Add Workspace opens the folder-browsing sheet, not the old dialog, and leaves the draft alone.
    act(() => {
      fireEvent.click(within(sheet).getByRole('button', { name: 'Add Workspace' }))
    })
    const add = await screen.findByRole('dialog', { name: 'Add Workspace' })
    expect(await within(add).findByRole('button', { name: 'site' })).toBeTruthy()
    expect(screen.queryByRole('dialog', { name: 'New project' })).toBeNull()
    expect(message().value).toBe('keep this draft')
    expect(sendMessage).not.toHaveBeenCalled()
  } finally {
    globalThis.fetch = realFetch
  }
})

test('a form inside the Add Workspace sheet does not send the composer it was opened from', async () => {
  useProjects.setState({ projects: [project], newChatProject: project, folder: null })
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://localhost').pathname
    if (init?.method === 'POST' && path === '/api/projects') {
      const body = JSON.parse(String(init.body))
      return new Response(JSON.stringify({ project: { ...project, id: 'p3', ...body } }), {
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response(JSON.stringify({ path: '/work', parent: '/', home: '/work', folders: [], truncated: false }), {
      headers: { 'content-type': 'application/json' },
    })
  }) as unknown as typeof fetch
  try {
    const { sendMessage } = renderComposer({ activeSessionId: null, activeSession: null } as Partial<ChatContextValue>)
    fireEvent.change(message(), { target: { value: 'not yet' } })
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /App/ }))
    })
    act(() => {
      fireEvent.click(
        within(screen.getByRole('dialog', { name: 'Start in' })).getByRole('button', { name: 'Add Workspace' }),
      )
    })
    const add = await screen.findByRole('dialog', { name: 'Add Workspace' })
    act(() => {
      fireEvent.click(within(add).getByRole('button', { name: 'Type a Path' }))
    })
    const page = screen.getByRole('dialog', { name: 'Type a Path' })
    fireEvent.change(within(page).getByLabelText('Path'), { target: { value: '/work/api' } })
    // The keyboard's Go submits the path form; it must stop there.
    fireEvent.submit(within(page).getByLabelText('Path').closest('form')!)
    await wait(50)
    expect(sendMessage).not.toHaveBeenCalled()
    expect(message().value).toBe('not yet')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('tapping + keeps the sheet mounted so it enters with data-starting-style and resets only on reopen', async () => {
  renderComposer()
  fireEvent.click(screen.getByRole('button', { name: 'Add photos, skills, and more' }))
  const popup = document.querySelector<HTMLElement>('[data-phone-sheet="Context"]')
  expect(popup).toBeTruthy()
  // Base UI only emits data-starting-style on open transitions when Drawer.Root stays mounted across openings.
  expect(popup?.hasAttribute('data-starting-style')).toBe(true)

  expect(screen.queryByRole('button', { name: /^Permissions/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /^Skills/ }))
  expect(document.querySelector('[data-phone-sheet="Skills"]')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Done' }))
  // Closing keeps the current subpage visible during the 450ms exit instead of flashing back to Context.
  expect(document.querySelector('[data-phone-sheet="Skills"]')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Add photos, skills, and more' }))
  expect(document.querySelector('[data-phone-sheet="Context"]')).toBeTruthy()
})

test('coming back to a chat with a draft, a tap on its open message does not let the page scroll', () => {
  renderComposer()
  fireEvent.change(message(), { target: { value: 'Half a thought' } })
  expect(frame().dataset.expanded).toBe('true')
  expect(document.activeElement).not.toBe(message())
  const at = [{ clientX: 40, clientY: 40 }]
  fireEvent.touchStart(message(), { touches: at })
  // Prevented: Safari's own focus scrolls the document under the keyboard.
  expect(fireEvent.touchEnd(message(), { touches: [], changedTouches: at })).toBe(false)
  expect(document.activeElement).toBe(message())
})
