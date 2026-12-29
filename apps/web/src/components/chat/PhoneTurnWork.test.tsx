import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { usePrefs } from '@/state/prefs'
import { useSidePanel } from '@/state/side-panel-store'
import { useSideDrafts } from '@/state/side-chat'
import type { Message, ToolDecision } from '@/types'
import { TurnView, type TurnGroup, type TurnStep } from './TurnTrace'
import { tallyTools } from './turn-work'

/*
 * A turn's steps on a phone (DESIGN.md → Phone → Turn activity): two lines in the chat, and every step in a sheet
 * over it, each opening to its details in place.
 */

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
  // The page's own entry under the sheet's (happy-dom's history otherwise starts at about:blank).
  window.history.pushState(null, '', 'http://localhost:3000/#/w/p1/s/s1')
})

afterEach(async () => {
  cleanup()
  window.matchMedia = realMatchMedia
  usePrefs.getState().set('steps', 'default')
  await new Promise((resolve) => setTimeout(resolve, 20))
})

function row(id: string, message: Partial<Message>): Message {
  return {
    id,
    sessionId: 's1',
    role: 'assistant',
    content: '',
    attachments: [],
    toolName: null,
    toolInput: null,
    toolStatus: null,
    status: 'complete',
    createdAt: 1,
    ...message,
  }
}
const tool = (id: string, toolName: string, toolInput: Record<string, unknown>, more: Partial<Message> = {}) =>
  row(id, { role: 'tool', toolName, toolInput, toolStatus: 'done', content: 'ok', ...more })

const read = tool('t1', 'read', { path: '/repo/src/rain.ts' }, { content: 'const drops = 12' })
const bash = tool('t2', 'bash', { command: 'cd /repo && bun test rain' }, { content: '12 pass' })
const words = row('x1', { content: 'The speed is set in **two places**, so I will change both.' })
const reply = row('y1', { content: 'It falls slower now.' })

function turnOf(work: TurnStep[], more: Partial<TurnGroup> = {}): TurnGroup {
  return {
    id: 'turn:u1',
    userMessageId: 'u1',
    work,
    finalMessages: [reply],
    startedAt: 0,
    endedAt: 57_000,
    live: false,
    ...more,
  }
}
const settled = turnOf([
  { kind: 'tools', tools: [read] },
  { kind: 'text', message: words },
  { kind: 'tools', tools: [bash] },
])

function view(turn: TurnGroup, onDecide: (id: string, decision: ToolDecision) => Promise<void> = async () => {}) {
  return (
    <ChatContext.Provider value={{ expandMessage: async () => {} } as unknown as ChatContextValue}>
      <TurnView turn={turn} onDecide={onDecide} workspace="/repo" />
    </ChatContext.Provider>
  )
}

const summary = () => screen.getByRole('button', { name: /^(Work(ed|ing)|Waiting)/ })
const inChat = (id: string) => document.querySelector(`[data-text="${id}"]`) !== null

/** The browser's Back: happy-dom's history.back() neither moves nor fires popstate. */
function systemBackTo(state: Record<string, unknown> | null) {
  act(() => {
    window.history.replaceState(state, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state }))
  })
}

test('a finished turn is two lines and the reply; a tap opens its steps in a sheet, and Back closes it', async () => {
  render(view(settled))
  expect(summary().textContent).toBe('Worked for 57s Ran 1 command, read 1 file')
  expect(inChat('x1')).toBe(false)
  expect(inChat('y1')).toBe(true)
  expect(document.querySelector('[data-slot="trace-collapsible-trigger"]')).toBeNull()

  fireEvent.click(summary())
  const sheet = await screen.findByRole('dialog', { name: 'Turn Activity' })
  const steps = within(sheet).getAllByRole('listitem')
  expect(steps.map((step) => step.textContent)).toEqual([
    'Read rain.tssrc/rain.ts',
    'The speed is set in two places, so I will change both.',
    'Ran a commandbun test rain',
  ])
  expect(window.history.state).toEqual({ activitySheet: 1 })

  systemBackTo(null)
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Turn Activity' })).toBeNull())
})

test('asking about a folded message leaves Turn Activity before opening Side Chat', async () => {
  const panels = useSidePanel.getState().projects
  const drafts = useSideDrafts.getState().drafts
  const chat = { activeSession: { id: 's1', projectId: 'rain' } } as ChatContextValue
  try {
    render(
      <ChatContext.Provider value={chat}>
        <TurnView turn={settled} onDecide={async () => {}} />
      </ChatContext.Provider>,
    )
    fireEvent.click(summary())
    const sheet = within(await screen.findByRole('dialog', { name: 'Turn Activity' }))
    fireEvent.click(sheet.getByRole('button', { name: /The speed is set/ }))
    fireEvent.click(await sheet.findByRole('button', { name: 'Ask in Side Chat' }))
    systemBackTo(null)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Turn Activity' })).toBeNull())
    expect(useSideDrafts.getState().drafts['local:s1']?.quote?.id).toBe(words.id)
    expect(useSidePanel.getState().projects['local:rain']?.tabs[0]?.tool).toBe('side-chat')
  } finally {
    useSidePanel.setState({ projects: panels })
    useSideDrafts.setState({ drafts })
  }
})

test('each step opens to its details in place, and more than one can be open', async () => {
  render(view(settled))
  fireEvent.click(summary())
  const sheet = within(await screen.findByRole('dialog', { name: 'Turn Activity' }))
  const command = sheet.getByRole('button', { name: /^Ran a command/ })
  expect(command.getAttribute('aria-expanded')).toBe('false')
  expect(sheet.queryByText('12 pass')).toBeNull()

  fireEvent.click(command)
  expect(command.getAttribute('aria-expanded')).toBe('true')
  // The whole command as it ran, then its output.
  expect(command.closest('li')!.textContent).toContain('$ cd /repo && bun test rain')
  expect(sheet.getByText('12 pass')).toBeTruthy()

  fireEvent.click(sheet.getByRole('button', { name: /^Read rain.ts/ }))
  expect(sheet.getByText('const drops = 12')).toBeTruthy()
  expect(sheet.getByText('12 pass')).toBeTruthy()
})

test('while the turn runs the words stay in the chat over what runs now; they go to the sheet when it ends', async () => {
  const running = tool('t2', 'bash', { command: 'bun test rain' }, { toolStatus: 'running', content: '' })
  const work: TurnStep[] = [
    { kind: 'tools', tools: [read] },
    { kind: 'text', message: words },
    { kind: 'tools', tools: [running] },
  ]
  const live = turnOf(work, { finalMessages: [], live: true, startedAt: Date.now() - 12_000 })
  const screenView = render(view(live))
  expect(summary().textContent).toMatch(/^Working for 1\ds Read 1 file$/)
  expect(inChat('x1')).toBe(true)
  expect(screen.getByRole('status').textContent).toBe('Running bun test rain')

  screenView.rerender(view(settled))
  await waitFor(() => expect(inChat('x1')).toBe(false))
  expect(screen.queryByRole('status')).toBeNull()
  expect(inChat('y1')).toBe(true)
})

test('the text being written stays one element, below the words, from its first word to the end of the turn', async () => {
  const work: TurnStep[] = [
    { kind: 'tools', tools: [read] },
    { kind: 'text', message: words },
    { kind: 'tools', tools: [bash] },
  ]
  const writing = { ...reply, content: 'It falls', status: 'streaming' as const }
  const screenView = render(view(turnOf(work, { finalMessages: [writing], live: true })))
  expect(summary().textContent).toStartWith('Working')
  const written = document.querySelector('[data-text="y1"]')!
  const folding = document.querySelector('[data-text="x1"]')!.closest('[data-slot="trace-collapsible-content"]')!
  expect(folding.contains(written)).toBe(false)
  // No copy button while it may still turn out to be a step.
  expect(screen.queryByRole('button', { name: 'Copy reply' })).toBeNull()

  screenView.rerender(view(settled))
  expect(await screen.findByRole('button', { name: 'Copy reply' })).toBeTruthy()
  expect(document.querySelector('[data-text="y1"]')).toBe(written)
})

test('a call waiting for approval is asked in the chat, without opening the sheet', () => {
  const pending = tool('t2', 'bash', { command: 'git push' }, { toolStatus: 'pending', content: '' })
  const onDecide = mock(async () => {})
  render(view(turnOf([{ kind: 'tools', tools: [read, pending] }], { finalMessages: [], live: true }), onDecide))
  expect(summary().textContent).toStartWith('Waiting for approval')
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
  expect(onDecide).toHaveBeenCalledWith('t2', 'approve')
})

test('Keep Steps Open keeps the steps in the chat', () => {
  usePrefs.getState().set('steps', 'verbose')
  render(view(settled))
  expect(summary().getAttribute('aria-expanded')).toBe('true')
  expect(inChat('x1')).toBe(true)
})

test('the tally names the two most telling kinds and counts a file once', () => {
  const edit = (id: string, path: string) => tool(id, 'edit', { path, edits: [] })
  expect(tallyTools([edit('a', 'a.ts'), edit('b', 'a.ts')])).toBe('Edited 1 file')
  expect(
    tallyTools([read, bash, bash, edit('a', 'a.ts'), edit('b', 'b.ts'), tool('g', 'grep', { pattern: 'x' })]),
  ).toBe('Edited 2 files, ran 2 commands, and 2 more')
  expect(tallyTools([tool('r', 'read', { path: 'a.ts' }, { toolStatus: 'running' })])).toBeNull()
})
