import { afterEach, expect, test } from 'bun:test'
import { setTerminal } from '@/api/endpoints'
import type { Project } from '@/types'
import { useProjects } from './projects-store'

const realFetch = globalThis.fetch
const project = (id: string) => ({ id, name: id }) as Project

afterEach(() => {
  globalThis.fetch = realFetch
  setTerminal(null)
  useProjects.getState().clear()
})

test('a list that arrives after another device was opened is dropped', async () => {
  let answer = (_response: Response) => {}
  globalThis.fetch = (() => new Promise<Response>((resolve) => (answer = resolve))) as unknown as typeof fetch
  setTerminal('a')
  const late = useProjects.getState().refresh()
  setTerminal('b')
  useProjects.getState().clear()
  useProjects.getState().setProjects([project('on-b')])
  answer(Response.json({ projects: [project('on-a')] }))
  await late
  expect(useProjects.getState().projects.map((item) => item.id)).toEqual(['on-b'])
})
