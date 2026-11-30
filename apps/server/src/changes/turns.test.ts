import { expect, test } from 'bun:test'
import type { MessageDTO } from '../types.ts'
import type { ChangeList } from './git-changes.ts'
import { turnChanges, turnFiles } from './turns.ts'

const ROOT = '/repo'
let n = 0

function message(role: MessageDTO['role'], extra: Partial<MessageDTO> = {}): MessageDTO {
  n += 1
  return {
    id: `m${n}`,
    sessionId: 's1',
    role,
    content: '',
    attachments: [],
    toolName: null,
    toolInput: null,
    toolStatus: null,
    status: 'complete',
    createdAt: n,
    ...extra,
  }
}

const user = (content: string) => message('user', { content })
const tool = (toolName: string, path: string, toolStatus: MessageDTO['toolStatus'] = 'done') =>
  message('tool', { toolName, toolInput: { path }, toolStatus })

test('each turn collects the files its edit and write calls wrote, inside and outside the repository', () => {
  const first = user('Fix the   header\nplease')
  const second = user('Only read things')
  const third = user('Write docs')
  const turns = turnFiles(
    [
      first,
      tool('edit', 'src/header.ts'),
      tool('write', '/repo/src/new.ts'),
      tool('edit', 'src/header.ts'),
      tool('read', 'src/other.ts'),
      tool('edit', 'src/denied.ts', 'denied'),
      tool('edit', 'src/failed.ts', 'error'),
      message('assistant', { content: 'Done.' }),
      second,
      tool('read', 'README.md'),
      third,
      tool('write', 'docs/guide.md'),
      tool('write', '/Users/me/.cursor/skills/x.md'),
    ],
    ROOT,
    ROOT,
  )
  expect(turns).toEqual([
    {
      id: first.id,
      prompt: 'Fix the header please',
      createdAt: first.createdAt,
      paths: ['src/header.ts', 'src/new.ts'],
      outside: [],
    },
    {
      id: third.id,
      prompt: 'Write docs',
      createdAt: third.createdAt,
      paths: ['docs/guide.md'],
      outside: ['/Users/me/.cursor/skills/x.md'],
    },
  ])
})

test('without a repository every written file is outside', () => {
  const ask = user('Go')
  expect(turnFiles([ask, tool('write', 'a.txt')], null, ROOT)).toEqual([
    { id: ask.id, prompt: 'Go', createdAt: ask.createdAt, paths: [], outside: ['a.txt'] },
  ])
})

test('a turn shows its files as they differ from HEAD now; committed ones lose their counts', () => {
  const ask = user('Go')
  const turns = turnFiles(
    [ask, tool('edit', 'a.ts'), tool('edit', 'b.ts'), tool('write', 'old.txt'), tool('write', '/tmp/x.md')],
    ROOT,
    ROOT,
  )
  const uncommitted: ChangeList = {
    git: true,
    branch: 'main',
    base: null,
    prefix: '',
    files: [
      { path: 'a.ts', status: 'modified', additions: 3, deletions: 1, binary: false },
      { path: 'new.txt', oldPath: 'old.txt', status: 'renamed', additions: 0, deletions: 0, binary: false },
      { path: 'z.ts', status: 'added', additions: 9, deletions: 0, binary: false },
    ],
    additions: 12,
    deletions: 1,
    truncated: false,
  }
  expect(turnChanges(turns, uncommitted)).toEqual([
    {
      id: ask.id,
      prompt: 'Go',
      createdAt: ask.createdAt,
      files: [
        { path: 'a.ts', status: 'modified', additions: 3, deletions: 1, binary: false, state: 'changed' },
        { path: 'b.ts', state: 'committed' },
        {
          path: 'new.txt',
          oldPath: 'old.txt',
          status: 'renamed',
          additions: 0,
          deletions: 0,
          binary: false,
          state: 'changed',
        },
        { path: '/tmp/x.md', state: 'outside' },
      ],
      additions: 3,
      deletions: 1,
    },
  ])
})
