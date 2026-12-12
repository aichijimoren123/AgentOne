import { afterEach, describe, expect, mock, test } from 'bun:test'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Message } from '@/types'
import { TurnActions } from './TurnActions'
import type { TurnGroup } from './TurnTrace'
import { forkRow, replyText } from './turn-reply'

/** Under a finished reply: copy its Markdown, or fork the chat from the end of that turn. */

function row(id: string, role: Message['role'], content: string, entry: string | null): Message {
  return {
    id,
    sessionId: 's',
    role,
    content,
    attachments: [],
    toolName: role === 'tool' ? 'bash' : null,
    toolInput: null,
    toolStatus: role === 'tool' ? 'done' : null,
    status: 'complete',
    createdAt: 1,
    projection: { sourceId: id, sourceEntryId: entry, key: id },
  } as Message
}

function turn(work: TurnGroup['work'], finalMessages: Message[]): TurnGroup {
  return { id: 't', userMessageId: 'u', work, finalMessages, startedAt: 0, endedAt: 1, live: false }
}

afterEach(() => {
  cleanup()
})

describe('a turn’s reply', () => {
  test('copies the final words, or the last words before the last tool', () => {
    const tool = row('tool', 'tool', '', 'e1')
    expect(replyText(turn([], [row('a', 'assistant', 'One. ', 'e1'), row('b', 'assistant', 'Two.', 'e2')]))).toBe(
      'One.\n\nTwo.',
    )
    expect(
      replyText(
        turn(
          [
            { kind: 'text', message: row('a', 'assistant', 'Checking.', 'e1') },
            { kind: 'tools', tools: [tool] },
          ],
          [],
        ),
      ),
    ).toBe('Checking.')
  })

  test('forks from the last row pi has saved', () => {
    const saved = row('a', 'assistant', 'Saved.', 'e1')
    expect(forkRow(turn([], [saved, row('b', 'assistant', 'Not yet.', null)]))).toBe('a')
    expect(forkRow(turn([], [row('b', 'assistant', 'Not yet.', null)]))).toBeNull()
  })
})

describe('the turn actions', () => {
  test('fork from the given row, and say why when the server refuses', async () => {
    const onFork = mock(async () => {
      throw new Error('Wait for this turn to finish before forking from it.')
    })
    render(<TurnActions text="Done." forkFrom="row-1" onFork={onFork} pinned />)
    fireEvent.click(screen.getByRole('button', { name: 'Fork chat from here' }))
    expect(onFork).toHaveBeenCalledWith('row-1')
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Wait for this turn to finish'))
  })

  test('copy says it copied', async () => {
    const writeText = mock(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    render(<TurnActions text="Done." forkFrom={null} pinned />)
    expect(screen.queryByRole('button', { name: 'Fork chat from here' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Copy reply' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy())
    expect(writeText).toHaveBeenCalledWith('Done.')
  })

  test('nothing to copy and nothing to fork shows nothing', () => {
    const { container } = render(<TurnActions text="  " forkFrom={null} pinned={false} />)
    expect(container.innerHTML).toBe('')
  })
})
