import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listFolders } from './folders.ts'

let dir: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'agent-desk-folders-')))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

test('folders are listed by name, with links to folders and without hidden ones or files', () => {
  mkdirSync(join(dir, 'b10'))
  mkdirSync(join(dir, 'b9'))
  mkdirSync(join(dir, 'Alpha'))
  mkdirSync(join(dir, '.git'))
  writeFileSync(join(dir, 'file.txt'), 'x')
  symlinkSync(join(dir, 'Alpha'), join(dir, 'linked'))
  symlinkSync(join(dir, 'file.txt'), join(dir, 'linked-file'))

  const listing = listFolders(join(dir, 'Alpha', '..'))
  expect(listing.path).toBe(dir)
  expect(listing.folders).toEqual(['Alpha', 'b9', 'b10', 'linked'])
  expect(listing.truncated).toBe(false)
  expect(listFolders('/').parent).toBeNull()
})

test('a missing folder or a file is not a folder to browse', () => {
  writeFileSync(join(dir, 'file.txt'), 'x')
  expect(() => listFolders(join(dir, 'nope'))).toThrow('There is no folder at')
  expect(() => listFolders(join(dir, 'file.txt'))).toThrow('no folder')
})

test('~ is the home folder', () => {
  const saved = process.env.HOME
  process.env.HOME = dir
  try {
    mkdirSync(join(dir, 'code'))
    expect(listFolders('~')).toMatchObject({ path: dir, home: dir, folders: ['code'] })
    expect(listFolders('~/code').path).toBe(join(dir, 'code'))
  } finally {
    process.env.HOME = saved
  }
})
