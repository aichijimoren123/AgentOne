import { expect, test } from 'bun:test'
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai'
import { displayItems, parseDisplaySource, preparingTool, sourceSnapshot } from './message-projection.ts'
import { isMessageTool } from '../runtimes/pi/message-tools.ts'

test('presentation comes from local registrations, not arbitrary tools with text input', () => {
  expect(isMessageTool('send_message')).toBe(true)
  expect(isMessageTool('write')).toBe(false)
  const snapshot = sourceSnapshot(
    fauxAssistantMessage(fauxToolCall('write', { text: 'not a message' }, { id: 'w' })),
    new Set(['w']),
    ['send_message'],
    true,
  )
  expect(displayItems(snapshot)[0].role).toBe('tool')
})

test('message lines and ordinary tools follow content order; ordinary text has one trailing row', () => {
  const message = fauxAssistantMessage([
    fauxText('First'),
    fauxToolCall('send_message', { text: 'First' }, { id: 'a' }),
    fauxToolCall('read', { path: 'x' }, { id: 'r' }),
    fauxToolCall('send_message', { text: 'Second' }, { id: 'b' }),
    fauxText('tail'),
    fauxText('end'),
  ])
  const items = displayItems(sourceSnapshot(message, new Set(['b', 'r', 'a']), ['send_message'], true))
  expect(items.map((item) => [item.key, item.position, item.role, item.content])).toEqual([
    ['call:a', 1, 'assistant', 'First'],
    ['call:r', 2, 'tool', ''],
    ['call:b', 3, 'assistant', 'Second'],
    ['text', 6, 'assistant', 'tailend'],
  ])
})

test('only exact ordinary-text duplicates disappear; identical message calls stay independent', () => {
  const message = fauxAssistantMessage([
    fauxText('same'),
    fauxText('same '),
    fauxToolCall('send_message', { text: 'same' }, { id: 'a' }),
    fauxToolCall('send_message', { text: 'same' }, { id: 'b' }),
  ])
  expect(
    displayItems(sourceSnapshot(message, new Set(['a', 'b']), ['send_message'], true)).map((item) => item.content),
  ).toEqual(['same', 'same', 'same '])
})

test('without message tools the legacy text joiner and text-before-tool layout stay unchanged', () => {
  const message = fauxAssistantMessage([fauxText('a'), fauxToolCall('read', {}, { id: 'r' }), fauxText('b')])
  const items = displayItems(sourceSnapshot(message, new Set(['r']), ['send_message'], true))
  expect(items.map((item) => item.key)).toEqual(['text', 'call:r'])
  expect(items[0].content).toBe('ab')
  message.stopReason = 'length'
  expect(displayItems(sourceSnapshot(message, new Set(['r']), ['send_message'], true))[0].content).toBe('ab')
})

test('complete-looking partial JSON is never shown before toolcall_end, even on interrupted final messages', () => {
  for (const stopReason of ['aborted', 'length', 'error'] satisfies ('aborted' | 'length' | 'error')[]) {
    const message = fauxAssistantMessage(
      [
        fauxToolCall('send_message', { text: 'complete' }, { id: 'a' }),
        fauxToolCall('send_message', { text: 'partial' }, { id: 'b' }),
      ],
      { stopReason },
    )
    const items = displayItems(sourceSnapshot(message, new Set(['a']), ['send_message'], true))
    expect(items.some((item) => item.content === 'complete')).toBe(true)
    expect(items.some((item) => item.content === 'partial')).toBe(false)
    expect(items.every((item) => item.status === 'complete')).toBe(true)
  }
})

test('invalid message arguments stay hidden and durable snapshot parsing rejects malformed data', () => {
  const message = fauxAssistantMessage(fauxToolCall('send_message', { text: 3 }, { id: 'a' }))
  const snapshot = sourceSnapshot(message, new Set(['a']), ['send_message'], false)
  expect(displayItems(snapshot)).toEqual([])
  expect(parseDisplaySource(JSON.stringify(snapshot))).toEqual(snapshot)
  expect(() => parseDisplaySource('{"blocks":[{}]}')).toThrow()
})

test('a text is written out once the model moves on, and the tool it writes next is named until its row shows', () => {
  const text = fauxText('I will write the file.')
  const call = fauxToolCall('write', { path: 'a.txt' }, { id: 'w' })
  const live = (content: (typeof text | typeof call)[], completed: string[] = []) =>
    sourceSnapshot(fauxAssistantMessage(content), new Set(completed), ['send_message'], false)

  expect(displayItems(live([text])).map((item) => item.status)).toEqual(['streaming'])
  expect(preparingTool(live([text]))).toBeNull()

  // Its arguments are still coming: no row for it yet, but the text before it is done.
  expect(displayItems(live([text, call])).map((item) => [item.key, item.status])).toEqual([['text', 'complete']])
  expect(preparingTool(live([text, call]))).toBe('write')

  expect(preparingTool(live([text, call], ['w']))).toBeNull()
  // A message line is not a tool to the reader, and a finished reply prepares nothing.
  expect(preparingTool(live([fauxToolCall('send_message', { text: 'hi' }, { id: 'm' })]))).toBeNull()
  expect(preparingTool(sourceSnapshot(fauxAssistantMessage([call]), new Set(), [], true))).toBeNull()
})

test('a text the provider marked as the reply says so, and the mark survives the stored snapshot', () => {
  const message = fauxAssistantMessage('All done.')
  const marked = sourceSnapshot(message, new Set(), [], false, true)
  expect(displayItems(marked)[0].answer).toBe(true)
  expect(parseDisplaySource(JSON.stringify(marked))).toEqual(marked)
  const plain = sourceSnapshot(message, new Set(), [], false)
  expect('answer' in displayItems(plain)[0]).toBe(false)
  expect(parseDisplaySource(JSON.stringify(plain))).toEqual(plain)
})
