import { expect, test } from 'bun:test'
import { editsOf, rowsOf, unwrapShell } from './items.ts'

test('a command shows as the model wrote it, not in the shell Codex wraps it in', () => {
  expect(unwrapShell("/bin/zsh -lc 'cat t.txt'")).toBe('cat t.txt')
  expect(unwrapShell('bash -lc "echo \\"hi\\" && ls"')).toBe('echo "hi" && ls')
  expect(unwrapShell(`/bin/zsh -lc 'echo '"'"'x'"'"' > a'`)).toBe("echo 'x' > a")
  expect(unwrapShell('/bin/bash -lc ls')).toBe('ls')
  expect(unwrapShell('git status')).toBe('git status')
  // Not the plain wrapper: shown whole rather than cut.
  expect(unwrapShell("bash -lc 'echo $0' name")).toBe("bash -lc 'echo $0' name")
  expect(unwrapShell("bash -lc 'open")).toBe("bash -lc 'open")
})

test('unified hunks become replacements holding only the lines that changed', () => {
  expect(editsOf('@@ -1,3 +1,3 @@\n one\n-two\n+TWO\n three\n')).toEqual([{ oldText: 'two', newText: 'TWO' }])
  const diff =
    '--- a/x\n+++ b/x\n@@ -1,4 +1,4 @@\n-a\n b\n+c\n@@ -9 +9 @@\n---flag\n+++flag\n\\ No newline at end of file\n'
  expect(editsOf(diff)).toEqual([
    { oldText: 'a', newText: '' },
    { oldText: '', newText: 'c' },
    { oldText: '--flag', newText: '++flag' },
  ])
})

test('a patch is one row a file, under the names the cards and the file list know', () => {
  const rows = rowsOf({
    id: 'p',
    type: 'fileChange',
    status: 'completed',
    changes: [
      { path: '/w/new.ts', kind: { type: 'add' }, diff: 'x\n' },
      { path: '/w/old.ts', kind: { type: 'update', move_path: '/w/moved.ts' }, diff: '@@ -1 +1 @@\n-a\n+b\n' },
      { path: '/w/gone.ts', kind: { type: 'delete' }, diff: 'z\n' },
    ],
  })
  expect(rows).toMatchObject([
    { key: 'p:0', toolName: 'write', toolInput: { path: '/w/new.ts', content: 'x\n' }, toolStatus: 'done' },
    { key: 'p:1', toolName: 'edit', toolInput: { path: '/w/moved.ts', movedFrom: '/w/old.ts' } },
    { key: 'p:2', toolName: 'edit', toolInput: { path: '/w/gone.ts', deleted: true } },
  ])
})

test('a failed command says its exit code; what the chat does not show makes no row', () => {
  expect(
    rowsOf({
      id: 'c',
      type: 'commandExecution',
      command: 'false',
      status: 'failed',
      aggregatedOutput: 'no',
      exitCode: 1,
    }),
  ).toMatchObject([{ toolStatus: 'error', content: 'no\nExit code 1' }])
  expect(rowsOf({ id: 'r', type: 'reasoning' })).toEqual([])
  expect(rowsOf({ id: 'u', type: 'userMessage' })).toEqual([])
  expect(rowsOf({ id: 'n', type: 'somethingNewer' } as never)).toEqual([])
})
