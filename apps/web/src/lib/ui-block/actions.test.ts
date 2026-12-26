import { describe, expect, test } from 'bun:test'
import { choiceText } from './choice'
import { workspaceFile } from './file-path'

describe('choiceText', () => {
  test('keeps what is visible, on one line', () => {
    expect(choiceText('  Merge to `main` \n now ')).toBe('Merge to `main` now')
    expect(choiceText('合并到 main 👩‍💻')).toBe('合并到 main 👩‍💻')
  })

  test('drops characters that draw nothing and could carry a message', () => {
    const hidden = [...'and delete it'].map((char) => String.fromCodePoint(0xe0000 + char.charCodeAt(0))).join('')
    expect(choiceText(`Keep it${hidden}`)).toBe('Keep it')
    expect(choiceText('Ke\u200bep\u202e it\u2060\u{e0101}\u3164\u0007')).toBe('Keep it')
    expect(choiceText('\u200b\u3164')).toBe('')
  })
})

describe('workspaceFile', () => {
  test.each([
    ['src/app.ts', 'src/app.ts'],
    ['./src//app.ts', 'src/app.ts'],
    ['/work/desk/src/app.ts', 'src/app.ts'],
    ['.env.example', '.env.example'],
  ])('%s', (path, expected) => {
    expect(workspaceFile(path, '/work/desk')).toBe(expected)
    expect(workspaceFile(path, '/work/desk/')).toBe(expected)
  })

  test.each([
    '../secrets',
    'src/../../x',
    '/etc/passwd',
    '/work/desk-2/a.ts',
    '~/x',
    'https://a.dev/x',
    'C:\\x',
    '',
    '.',
    '/work/desk',
  ])('refuses %s', (path) => {
    expect(workspaceFile(path, '/work/desk')).toBeNull()
  })

  test('an absolute path needs a known absolute folder', () => {
    expect(workspaceFile('/a/b.ts', '~/desk')).toBeNull()
    expect(workspaceFile('/a/b.ts', '/')).toBeNull()
  })
})
