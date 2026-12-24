import { afterEach, expect, mock, test } from 'bun:test'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Message } from '@/types'
import { ToolTrace } from './ToolTrace'

/** `watch_video` in a chat: who gets the video before you approve, and the question with its answer after. */

function call(status: Message['toolStatus'], input: Record<string, unknown>, content = ''): Message {
  return {
    id: 'm1',
    sessionId: 's1',
    role: 'tool',
    content,
    attachments: [],
    toolName: 'watch_video',
    toolInput: input,
    toolStatus: status,
    status: 'complete',
    createdAt: 1,
  }
}

const input = { path: '.agentone/attachments/up_1/demo.mp4', question: 'When does the error show?' }

afterEach(cleanup)

test('the approval card names the file and the model it goes to, with the question under Details', () => {
  const onDecide = mock(async () => {})
  render(<ToolTrace tools={[call('pending', { ...input, sentTo: 'Gemini 4 (gate)' })]} onDecide={onDecide} />)
  expect(screen.getByText('Sends it, with sound, to Gemini 4 (gate).')).toBeTruthy()
  expect(screen.getByText('demo.mp4')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /Details/ }))
  expect(screen.getByText('When does the error show?')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
  expect(onDecide).toHaveBeenCalledWith('m1', 'approve')
})

test('once watched, the line opens to the question and the answer as text', () => {
  const tool = call('done', { ...input, start: 10, end: 76 }, 'At **0:12** a red error shows.')
  const { container } = render(<ToolTrace tools={[tool]} onDecide={async () => {}} />)
  const line = screen.getByRole('button', { name: /Watched demo\.mp4, 0:10–1:16/ })
  fireEvent.click(line)
  expect(screen.getByText('When does the error show?')).toBeTruthy()
  expect(container.querySelector('strong')?.textContent).toBe('0:12')
})
