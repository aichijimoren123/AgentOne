import { afterEach, describe, expect, mock, test } from 'bun:test'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Message } from '@/types'
import { QueuedButton, QueueSheet } from './QueuedMessages'

/**
 * Messages sent while the agent works wait in a queue (docs/plan/lody-m1.md, L1). A "Queued N" button
 * above the composer opens a sheet listing them; each can be sent now (it goes in once the running
 * step's tools finish) or deleted. The sheet stays open when the last one goes.
 */

const queued = (id: string, content: string, delivery: 'steer' | 'followUp' = 'followUp') =>
  ({
    id,
    sessionId: 's1',
    role: 'user',
    content,
    attachments: [],
    toolName: null,
    toolInput: null,
    toolStatus: null,
    status: 'pending',
    queued: delivery,
    createdAt: 1,
  }) as Message

afterEach(cleanup)

describe('the Queued button', () => {
  test('shows how many are waiting, and opens the sheet', () => {
    const onOpen = mock(() => {})
    render(<QueuedButton messages={[queued('a', 'one'), queued('b', 'two')]} onOpen={onOpen} />)
    const button = screen.getByRole('button', { name: 'Queued, 2 messages' })
    expect(button.textContent).toBe('Queued2')
    fireEvent.click(button)
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  test('is not there when nothing waits', () => {
    render(<QueuedButton messages={[]} onOpen={() => {}} />)
    expect(screen.queryByRole('button', { name: /Queued/ })).toBeNull()
  })
})

describe('the Queue sheet', () => {
  function open(
    messages: Message[],
    handlers: { onSendNow?: (id: string) => void; onDelete?: (id: string) => void } = {},
  ) {
    const onOpenChange = mock<(open: boolean) => void>(() => {})
    const props = {
      open: true,
      onOpenChange,
      messages,
      onSendNow: handlers.onSendNow ?? (() => {}),
      onDelete: handlers.onDelete ?? (() => {}),
    }
    const view = render(<QueueSheet {...props} />)
    return { ...view, onOpenChange, props }
  }

  test('is titled Queue and closes from the button on its right', () => {
    const { onOpenChange } = open([queued('a', '你好')])
    expect(screen.getByText('Queue')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close queue' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  test('lists each message as a row with a line under it, in the order they will go', () => {
    open([queued('a', 'later one'), queued('b', 'urgent one', 'steer')])
    const rows = screen.getAllByRole('listitem')
    // A steer goes first: it is delivered before any follow-up.
    expect(rows.map((row) => row.querySelector('[data-slot="queued-text"]')?.textContent)).toEqual([
      'urgent one',
      'later one',
    ])
    for (const row of rows) expect(row.className).toContain('border-b')
  })

  test('the up arrow sends that message now', () => {
    const onSendNow = mock<(id: string) => void>(() => {})
    open([queued('a', 'run the tests')], { onSendNow })
    fireEvent.click(screen.getByRole('button', { name: 'Send “run the tests” now' }))
    expect(onSendNow).toHaveBeenCalledWith('a')
  })

  test('a message already going in next has nothing to send sooner', () => {
    open([queued('a', 'run the tests', 'steer')])
    const arrow = screen.getByRole('button', { name: 'Send “run the tests” now' }) as HTMLButtonElement
    expect(arrow.disabled).toBe(true)
    expect(screen.getByText('After this step')).toBeTruthy()
  })

  test('the trash deletes that message', () => {
    const onDelete = mock<(id: string) => void>(() => {})
    open([queued('a', 'never mind')], { onDelete })
    fireEvent.click(screen.getByRole('button', { name: 'Delete “never mind”' }))
    expect(onDelete).toHaveBeenCalledWith('a')
  })

  test('the buttons have no border and press with the icon-button wash', () => {
    open([queued('a', 'x')])
    for (const name of ['Send “x” now', 'Delete “x”']) {
      const button = screen.getByRole('button', { name })
      expect(button.className).not.toMatch(/\bborder\b|\bring-1\b/)
      expect(button.className).toContain('active:bg-surface-active')
    }
  })

  test('with the last message gone it stays open, saying the queue is empty', () => {
    const { rerender, props, onOpenChange } = open([queued('a', 'x')])
    rerender(<QueueSheet {...props} messages={[]} />)
    expect(screen.getByText('Queue')).toBeTruthy()
    expect(screen.getByText('Nothing queued')).toBeTruthy()
    expect(onOpenChange).not.toHaveBeenCalled()
  })
})
