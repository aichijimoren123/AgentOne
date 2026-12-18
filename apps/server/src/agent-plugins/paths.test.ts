import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  dataDirOf,
  expandPlaceholders,
  inspectRootEntry,
  isWithinRoot,
  pluginsHome,
  resolveCommand,
  resolveContainedPath,
  resolveWithNonexistent,
} from './paths.ts'

let dir: string
let root: string
let outside: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ap-paths-')))
  root = join(dir, 'plugin')
  outside = join(dir, 'outside')
  mkdirSync(join(root, 'bin'), { recursive: true })
  mkdirSync(outside, { recursive: true })
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

test('pluginsHome and dataDirOf honor AGENT_PLUGINS_DIR', () => {
  const prev = process.env.AGENT_PLUGINS_DIR
  try {
    process.env.AGENT_PLUGINS_DIR = join(dir, 'custom-plugins')
    expect(pluginsHome()).toBe(join(dir, 'custom-plugins'))
    expect(dataDirOf('demo')).toBe(join(dir, 'plugin-data', 'demo'))
  } finally {
    process.env.AGENT_PLUGINS_DIR = prev
  }
})

test('expandPlaceholders replaces PLUGIN_ROOT and PLUGIN_DATA once and non-recursively', () => {
  // Even when root itself contains "${PLUGIN_DATA}", replacement must not be rescanned.
  const vars = { root: '/tmp/${PLUGIN_DATA}/plug', data: '/var/data/plug' }
  expect(expandPlaceholders('${PLUGIN_ROOT}/cfg:${PLUGIN_DATA}/db', vars)).toBe(
    '/tmp/${PLUGIN_DATA}/plug/cfg:/var/data/plug/db',
  )
  // Unrecognized placeholders remain literal.
  expect(expandPlaceholders('${PLUGIN_ROOTX} ${HOME} ${PLUGIN_DATA}', vars)).toBe(
    '${PLUGIN_ROOTX} ${HOME} /var/data/plug',
  )
})

test('isWithinRoot and resolveContainedPath enforce containment including symlinks', () => {
  const insideFile = join(root, 'bin', 'run')
  writeFileSync(insideFile, '#!/bin/sh\n')
  const outsideFile = join(outside, 'secret')
  writeFileSync(outsideFile, 'secret')
  symlinkSync(outsideFile, join(root, 'escape-link'))
  symlinkSync(insideFile, join(root, 'ok-link'))

  expect(isWithinRoot(root, root)).toBe(true)
  expect(isWithinRoot(root, insideFile)).toBe(true)
  expect(isWithinRoot(root, outsideFile)).toBe(false)

  expect(resolveContainedPath(root, './bin/run', { requireDotSlash: true }).ok).toBe(true)
  expect(resolveContainedPath(root, './ok-link', { requireDotSlash: true }).ok).toBe(true)
  expect(resolveContainedPath(root, 'bin/run', { requireDotSlash: true }).ok).toBe(false)
  expect(resolveContainedPath(root, '../outside/secret').ok).toBe(false)
  expect(resolveContainedPath(root, './escape-link', { requireDotSlash: true }).ok).toBe(false)

  // Non-existent path under symlinked dir pointing outside must also be rejected.
  symlinkSync(outside, join(root, 'dir-escape'))
  expect(resolveContainedPath(root, './dir-escape/new.txt', { requireDotSlash: true, allowNonexistent: true }).ok).toBe(
    false,
  )
  expect(resolveWithNonexistent(join(root, 'new-dir', 'sub')).startsWith(root)).toBe(true)
})

test('inspectRootEntry verifies existence, kind, and symlink containment', () => {
  writeFileSync(join(root, 'plugin.json'), '{}')
  writeFileSync(join(outside, 'ext.json'), '{}')
  symlinkSync(join(outside, 'ext.json'), join(root, 'bad.json'))
  mkdirSync(join(root, 'skills'))

  expect(inspectRootEntry(root, 'missing.json', 'file').kind).toBe('missing')
  expect(inspectRootEntry(root, 'plugin.json', 'file').kind).toBe('ok')
  expect(inspectRootEntry(root, 'skills', 'file').kind).toBe('invalid')
  expect(inspectRootEntry(root, 'plugin.json', 'directory').kind).toBe('invalid')
  expect(inspectRootEntry(root, 'bad.json', 'file').kind).toBe('invalid')
})

test('resolveCommand enforces ./ containment, executable bit, and single bare token', () => {
  const execFile = join(root, 'bin', 'ok')
  writeFileSync(execFile, '#!/bin/sh\nexit 0\n')
  chmodSync(execFile, 0o755)

  const nonExec = join(root, 'bin', 'noexec')
  writeFileSync(nonExec, '#!/bin/sh\nexit 0\n')
  chmodSync(nonExec, 0o644)

  const outExec = join(outside, 'out')
  writeFileSync(outExec, '#!/bin/sh\nexit 0\n')
  chmodSync(outExec, 0o755)
  symlinkSync(outExec, join(root, 'bin', 'link-out'))

  expect(resolveCommand('./bin/ok', root)).toEqual({ ok: true, command: execFile })
  expect(resolveCommand('./bin/noexec', root).ok).toBe(false)
  expect(resolveCommand('./bin/link-out', root).ok).toBe(false)
  expect(resolveCommand('../outside/out', root).ok).toBe(false)
  expect(resolveCommand('bin/ok', root).ok).toBe(false)
  expect(resolveCommand('/bin/sh', root).ok).toBe(false)
  expect(resolveCommand('${PLUGIN_ROOT}/bin/ok', root).ok).toBe(false)
  expect(resolveCommand('sh -c ls', root).ok).toBe(false)
  expect(resolveCommand('sh', root).ok).toBe(true)
  expect(resolveCommand('definitely-missing-executable-xyz-999', root).ok).toBe(false)
})
