import { expect, test } from 'bun:test'
import { composeSessionAction } from './use-session-route'
import {
  backToHostList,
  newChatRoutePath,
  paneKey,
  parseHashRoute,
  sessionRoutePath,
  stackDirection,
  workspaceSessionsPath,
} from './use-hash-route'

test('hash routes keep the workspace and add a mobile thread on top', () => {
  expect(parseHashRoute('')).toEqual({ name: 'chat' })
  expect(parseHashRoute('#/hosts')).toEqual({ name: 'hosts' })
  expect(parseHashRoute('#/hosts/abc')).toEqual({ name: 'chat', hostId: 'abc' })
  expect(parseHashRoute('#/hosts/abc/s/sess%2F1')).toEqual({ name: 'chat', hostId: 'abc', sessionId: 'sess/1' })
  expect(parseHashRoute('#/hosts/abc/new')).toEqual({ name: 'chat', hostId: 'abc', compose: true })
  expect(parseHashRoute('#/hosts/abc/w/proj%201')).toEqual({ name: 'chat', hostId: 'abc', projectId: 'proj 1' })
  expect(parseHashRoute('#/hosts/abc/w/proj/s/sess')).toEqual({
    name: 'chat',
    hostId: 'abc',
    projectId: 'proj',
    sessionId: 'sess',
  })
  expect(parseHashRoute(`#${workspaceSessionsPath('proj', 'host')}`)).toEqual({
    name: 'chat',
    hostId: 'host',
    projectId: 'proj',
  })
  expect(parseHashRoute('#/s/sess')).toEqual({ name: 'chat', sessionId: 'sess' })
  expect(parseHashRoute('#/new')).toEqual({ name: 'chat', compose: true })
  expect(parseHashRoute('#/review')).toEqual({ name: 'review' })
  expect(parseHashRoute('#/settings/models')).toEqual({ name: 'settings', section: 'models' })
  expect(parseHashRoute('#/plugins/skills')).toEqual({ name: 'plugins', tab: 'skills' })
})

test('thread paths round-trip through the parser', () => {
  expect(parseHashRoute(`#${sessionRoutePath('sess 1', 'host 1')}`)).toEqual({
    name: 'chat',
    hostId: 'host 1',
    sessionId: 'sess 1',
  })
  expect(parseHashRoute(`#${newChatRoutePath('host')}`)).toEqual({ name: 'chat', hostId: 'host', compose: true })
  expect(parseHashRoute(`#${sessionRoutePath('sess', null)}`)).toEqual({ name: 'chat', sessionId: 'sess' })
  expect(newChatRoutePath(null)).toBe('/new')
})

test('list to chat is a forward pane change and chat to list is back', () => {
  const list = { name: 'chat' as const, hostId: 'h' }
  const thread = { name: 'chat' as const, hostId: 'h', sessionId: 's' }
  expect(paneKey(list)).toBe('chat:h:list')
  expect(paneKey({ name: 'chat', hostId: 'h', projectId: 'p' })).toBe('chat:h:w:p')
  expect(paneKey(thread)).toBe('chat:h:s:s')
  expect(paneKey(list)).not.toBe(paneKey(thread))
  const sessions = { name: 'chat' as const, hostId: 'h', projectId: 'p' }
  expect(stackDirection(list, sessions)).toBe('forward')
  expect(stackDirection(sessions, thread)).toBe('forward')
  expect(stackDirection(thread, sessions)).toBe('back')
  expect(stackDirection(sessions, list)).toBe('back')
  expect(stackDirection(list, thread)).toBe('forward')
  expect(stackDirection(thread, list)).toBe('back')
  expect(stackDirection({ name: 'settings', section: null }, list)).toBe('back')
  expect(stackDirection(list, { name: 'review' })).toBe('forward')
})

test('backToHostList pops a phone host push and replaces a deep link', () => {
  window.history.pushState(null, '', '/#/hosts')
  window.history.pushState({ mobileStack: 'host' }, '', '/#/hosts/abc')
  backToHostList()
  expect(window.location.hash).toBe('#/hosts')

  window.history.replaceState(null, '', '/#/hosts/abc')
  backToHostList()
  expect(window.location.hash).toBe('')
  window.history.pushState(null, '', '/')
})

test('composing replaces the URL only after a session is created from an empty chat', () => {
  expect(composeSessionAction(null, null, true)).toBe('none')
  expect(composeSessionAction(null, 'created', true)).toBe('replace')
  expect(composeSessionAction('open', 'open', true)).toBe('clear')
  expect(composeSessionAction('open', 'other', true)).toBe('none')
  expect(composeSessionAction(null, 'created', false)).toBe('none')
})
