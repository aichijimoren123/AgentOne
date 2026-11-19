import { expect, test } from 'bun:test'
import { parseSshHosts } from './folders.ts'

test('ssh config hosts skip patterns and keep every alias once', () => {
  const config = [
    'Host *',
    '  ServerAliveInterval 30',
    'Host devbox build-1',
    '  HostName 10.0.0.2',
    'host=gpu',
    'Host *.example.com !bastion',
    'Host devbox',
    '# Host commented',
  ].join('\n')
  expect(parseSshHosts(config)).toEqual(['devbox', 'build-1', 'gpu'])
})
