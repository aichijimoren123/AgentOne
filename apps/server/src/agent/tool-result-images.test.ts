import { expect, test } from 'bun:test'
import { MOVED_IMAGE_PLACEHOLDER, moveToolResultImages } from './tool-result-images.ts'

const image = (data: string) => ({ type: 'image', source: { type: 'base64', media_type: 'image/png', data } })
const toolUse = { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'read', input: { path: 'a.png' } }] }

test('an image a tool returned moves out of its tool_result, after the tool results', () => {
  const payload = {
    model: 'm',
    messages: [
      { role: 'user', content: [{ type: 'text', text: 'look' }] },
      toolUse,
      {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't1',
            content: [{ type: 'text', text: 'Read image' }, image('AAA'), image('BBB')],
            cache_control: { type: 'ephemeral' },
          },
          { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'plain' }] },
        ],
      },
    ],
  }
  const fixed = moveToolResultImages(payload) as { model: string; messages: { content: unknown }[] }
  expect(fixed.model).toBe('m')
  expect(fixed.messages[2]?.content).toEqual([
    {
      type: 'tool_result',
      tool_use_id: 't1',
      content: [
        { type: 'text', text: 'Read image' },
        { type: 'text', text: MOVED_IMAGE_PLACEHOLDER },
      ],
    },
    { type: 'tool_result', tool_use_id: 't2', content: [{ type: 'text', text: 'plain' }] },
    { type: 'text', text: 'Images from tool call t1:' },
    image('AAA'),
    { ...image('BBB'), cache_control: { type: 'ephemeral' } },
  ])
  // The input is not changed in place.
  expect((payload.messages[2]?.content[0] as { content: unknown[] }).content).toHaveLength(3)
})

test('requests without images in tool results are left as they are', () => {
  const payload = {
    messages: [
      { role: 'user', content: [image('AAA'), { type: 'text', text: 'a screenshot I pasted' }] },
      toolUse,
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'text only' }] },
    ],
  }
  expect(moveToolResultImages(payload)).toBeUndefined()
  expect(moveToolResultImages({ input: [] })).toBeUndefined()
  expect(moveToolResultImages(null)).toBeUndefined()
})
