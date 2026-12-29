import { afterEach, beforeEach, expect, test } from 'bun:test'
import { fauxAssistantMessage } from '@earendil-works/pi-ai'
import { FAUX_MODEL, openTestDesk, type TestDesk } from '../fixtures/test-desk.ts'
import { getSession, insertMessage, listMessages } from './session-store.ts'

let t: TestDesk
let id: string
beforeEach(async () => {
  t = await openTestDesk()
  id = (await t.newSession()).id
})
afterEach(async () => {
  await t.close()
})

const path = () => `/api/sessions/${id}/side-chat`
const ask = (question: string, quoteId?: string) => t.post(path(), { question, quoteId, model: FAUX_MODEL })
const count = () =>
  t.desk.db
    .query<{ n: number }, []>("SELECT count(*) AS n FROM side_chat_turns WHERE answer != '' OR error IS NOT NULL")
    .get()!.n

async function listen() {
  const reader = (await t.get(`${path()}/stream`)).body!.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  return {
    async until(pattern: string) {
      while (!text.includes(pattern)) {
        const { value, done } = await reader.read()
        if (done) throw new Error('Side chat stream closed early.')
        text += value
      }
      return text
    },
    close: () => reader.cancel(),
  }
}

test('side questions stream while the main agent is busy and never enter its transcript or queue', async () => {
  const main = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  let context = ''
  t.faux.setResponses([
    async () => {
      started.resolve()
      await main.promise
      return fauxAssistantMessage('Main done.')
    },
    (input) => {
      context = JSON.stringify(input.messages)
      return fauxAssistantMessage('Side answer.')
    },
  ])
  await t.json(t.post(`/api/sessions/${id}/messages`, { content: 'Work on this', model: FAUX_MODEL }), 202)
  await started.promise
  const stream = await listen()
  try {
    expect(await stream.until('"turns":[]')).toContain('event: snapshot')
    const session = getSession(t.desk.db, id)
    await t.json(ask('What does it mean?'), 202)
    const output = await stream.until('"running":false')
    expect(output).toContain('event: delta')
    expect(output).toContain('Side answer.')
    expect(context).toContain('Work on this')
    expect(context).not.toContain('toolsAdded')
    expect(t.desk.agent.isBusy(id)).toBe(true)
    expect(getSession(t.desk.db, id)).toEqual(session)
    expect(listMessages(t.desk.db, id).map((m) => m.content)).toEqual(['Work on this'])
  } finally {
    main.resolve()
    await stream.close()
    await t.settled(id)
  }
  expect((await t.messages(id)).map((m) => m.content)).toEqual(['Work on this', 'Main done.'])
})

test('an older quote is resolved by id, and the next side question sees that exchange but not unsent text', async () => {
  const add = (content: string) =>
    insertMessage(t.desk.db, { sessionId: id, role: 'assistant', content, status: 'complete' })
  const quote = add('The branch points to a commit.')
  for (let i = 0; i < 14; i++) add(`More text ${i}`)
  insertMessage(t.desk.db, { sessionId: id, role: 'tool', content: 'tool output', status: 'complete' })
  insertMessage(t.desk.db, {
    sessionId: id,
    role: 'user',
    content: 'not sent yet',
    queued: 'followUp',
    status: 'pending',
  })
  const requests: string[] = []
  t.faux.setResponses(
    ['A pointer.', 'Yes.'].map((answer) => (input) => {
      requests.push(JSON.stringify(input.messages))
      return fauxAssistantMessage(answer)
    }),
  )
  await t.json(ask('What is a branch?', quote.id), 202)
  await t.waitFor(() => count() === 1, 'missing first answer')
  await t.json(ask('Can it move?'), 202)
  await t.waitFor(() => count() === 2, 'missing second answer')
  expect(requests[0]).toContain(quote.id)
  expect(requests[0]).toContain(quote.content)
  expect(requests[0]).not.toContain('tool output')
  expect(requests[0]).not.toContain('not sent yet')
  expect(requests[1]).toContain('A pointer.')
  const stream = await listen()
  try {
    const snapshot = await stream.until('Can it move?')
    expect(snapshot).toContain('A pointer.')
    expect(snapshot).toContain(quote.content)
  } finally {
    await stream.close()
  }
  await t.json(t.del(`/api/sessions/${id}`))
  expect(count()).toBe(0)
})

test('a failed answer reports its error and leaves Side Chat free to try again', async () => {
  t.faux.setResponses([
    fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'Model unavailable' }),
    fauxAssistantMessage('Recovered.'),
  ])
  const stream = await listen()
  try {
    await t.json(ask('First'), 202)
    expect(await stream.until('Model unavailable')).toContain('"running":false')
    await t.json(ask('Again'), 202)
    expect(await stream.until('Recovered.')).toContain('Again')
  } finally {
    await stream.close()
  }
})

test('only a visible text message in this chat can be quoted', async () => {
  const other = await t.newSession()
  const foreign = insertMessage(t.desk.db, {
    sessionId: other.id,
    role: 'user',
    content: 'another chat',
    status: 'complete',
  })
  const tool = insertMessage(t.desk.db, { sessionId: id, role: 'tool', content: 'log', status: 'complete' })
  expect((await ask('Explain', foreign.id)).status).toBe(400)
  expect((await ask('Explain', tool.id)).status).toBe(400)
  expect((await ask(' ')).status).toBe(400)
  expect((await ask('a'.repeat(8001))).status).toBe(400)
  expect((await t.get('/api/sessions/unknown/side-chat/stream')).status).toBe(404)
  expect(count()).toBe(0)
})

test('a second side request cannot overlap; stopping the first allows another and late output stays stopped', async () => {
  const hold = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  t.faux.setResponses([
    async () => {
      started.resolve()
      await hold.promise
      return fauxAssistantMessage('Late')
    },
    fauxAssistantMessage('Next'),
  ])
  try {
    const turn = await t.json(ask('First'), 202)
    await started.promise
    const reading = await listen()
    try {
      const snapshot = await reading.until('"running":true')
      expect(snapshot.match(/"question":"First"/g)).toHaveLength(1)
    } finally {
      await reading.close()
    }
    expect((await ask('Too soon')).status).toBe(409)
    await t.json(t.post(`${path()}/${turn.id}/stop`))
    hold.resolve()
    await t.json(ask('Next'), 202)
    await t.waitFor(() => count() === 2, 'the second answer did not finish')
    const stream = await listen()
    try {
      const snapshot = await stream.until('Next')
      expect(snapshot).toContain('Stopped.')
      expect(snapshot).not.toContain('Late')
    } finally {
      await stream.close()
    }
  } finally {
    hold.resolve()
  }
})
