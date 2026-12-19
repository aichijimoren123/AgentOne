import { readFileSync } from 'node:fs'
import { validateExtensionsObject } from './manifest.ts'
import { expandPlaceholders, inspectRootEntry, resolveCommand } from './paths.ts'
import {
  DESK_EXTENSION_NAMESPACE,
  HOOK_EVENTS,
  hooksSchemaFor,
  isPlainObject,
  SPEC_VERSION,
  type Diagnostic,
  type HookEvent,
  type SpecVersion,
} from './spec.ts'

export type HookHandler = {
  event: HookEvent
  index: number
  command: string
  args: string[]
  failClosed: boolean
  extensions?: Record<string, Record<string, unknown>>
}

const TOP_KEYS = new Set(['$schema', 'hooks'])
const HANDLER_KEYS = new Set(['command', 'args', 'extensions'])
const VALID_EVENTS = new Set<string>(HOOK_EVENTS)

export function loadHooks(
  realRoot: string,
  realDataDir: string,
  specVersion: SpecVersion = SPEC_VERSION,
): { hooks: HookHandler[]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = []
  const entry = inspectRootEntry(realRoot, 'hooks.json', 'file')
  if (entry.kind === 'missing') return { hooks: [], diagnostics }
  const expectedSchema = hooksSchemaFor(specVersion)
  if (!expectedSchema) {
    // Agent Plugins 1.0.0 has no hooks component; a hooks.json next to a 1.0.0 manifest targets another version.
    diagnostics.push({
      level: 'error',
      scope: 'hooks',
      where: 'hooks.json',
      message: `plugin.json targets Agent Plugins ${specVersion}, which has no hooks, so hooks.json was ignored.`,
    })
    return { hooks: [], diagnostics }
  }
  if (entry.kind === 'invalid') {
    diagnostics.push({ level: 'error', scope: 'hooks', where: 'hooks.json', message: entry.reason })
    return { hooks: [], diagnostics }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(entry.path, 'utf8'))
  } catch (error) {
    diagnostics.push({
      level: 'error',
      scope: 'hooks',
      where: 'hooks.json',
      message: `hooks.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    })
    return { hooks: [], diagnostics }
  }

  if (!isPlainObject(parsed)) {
    diagnostics.push({
      level: 'error',
      scope: 'hooks',
      where: 'hooks.json',
      message: 'hooks.json must be a JSON object.',
    })
    return { hooks: [], diagnostics }
  }

  for (const key of Object.keys(parsed)) {
    if (!TOP_KEYS.has(key)) {
      diagnostics.push({
        level: 'error',
        scope: 'hooks',
        where: key,
        message: `Unknown top-level field "${key}" in hooks.json.`,
      })
      return { hooks: [], diagnostics }
    }
  }

  if (parsed.$schema !== expectedSchema) {
    diagnostics.push({
      level: 'error',
      scope: 'hooks',
      where: '$schema',
      message: `Unsupported or mismatched hooks.json $schema "${String(parsed.$schema ?? '')}". Expected "${expectedSchema}".`,
    })
    return { hooks: [], diagnostics }
  }

  if (!isPlainObject(parsed.hooks)) {
    diagnostics.push({
      level: 'error',
      scope: 'hooks',
      where: 'hooks',
      message: 'hooks.json requires a "hooks" object.',
    })
    return { hooks: [], diagnostics }
  }

  const vars = { root: realRoot, data: realDataDir }
  const hooks: HookHandler[] = []

  for (const [eventName, rawHandlers] of Object.entries(parsed.hooks)) {
    if (!VALID_EVENTS.has(eventName)) {
      diagnostics.push({
        level: 'error',
        scope: 'hooks',
        where: `hooks.${eventName}`,
        message: `Unknown hook event "${eventName}" in hooks.json.`,
      })
      continue
    }
    if (!Array.isArray(rawHandlers) || rawHandlers.length === 0) {
      diagnostics.push({
        level: 'error',
        scope: 'hooks',
        where: `hooks.${eventName}`,
        message: `Hook event "${eventName}" must be a non-empty array of handlers.`,
      })
      continue
    }

    const event = eventName as HookEvent
    for (let index = 0; index < rawHandlers.length; index++) {
      const rawHandler = rawHandlers[index]
      const where = `hooks.${event}[${index}]`
      if (!isPlainObject(rawHandler)) {
        diagnostics.push({ level: 'error', scope: 'hooks', where, message: 'Handler entry must be an object.' })
        continue
      }

      const unknownKey = Object.keys(rawHandler).find((key) => !HANDLER_KEYS.has(key))
      if (unknownKey) {
        diagnostics.push({
          level: 'error',
          scope: 'hooks',
          where,
          message: `Unknown field "${unknownKey}" in hook handler.`,
        })
        continue
      }

      if (typeof rawHandler.command !== 'string') {
        diagnostics.push({ level: 'error', scope: 'hooks', where, message: 'Hook handler requires "command".' })
        continue
      }

      const cmd = resolveCommand(rawHandler.command, realRoot)
      if (!cmd.ok) {
        diagnostics.push({ level: 'error', scope: 'hooks', where, message: cmd.reason })
        continue
      }

      const args: string[] = []
      if (rawHandler.args !== undefined) {
        if (!Array.isArray(rawHandler.args) || rawHandler.args.some((item) => typeof item !== 'string')) {
          diagnostics.push({
            level: 'error',
            scope: 'hooks',
            where,
            message: 'Hook handler "args" must be an array of strings.',
          })
          continue
        }
        for (const arg of rawHandler.args) {
          args.push(expandPlaceholders(arg, vars))
        }
      }

      let extensions: Record<string, Record<string, unknown>> | undefined
      let failClosed = false
      if (rawHandler.extensions !== undefined) {
        const checked = validateExtensionsObject(rawHandler.extensions, `${where}.extensions`)
        if (!checked.ok) {
          diagnostics.push({ level: 'error', scope: 'hooks', where: `${where}.extensions`, message: checked.error })
          continue
        }
        extensions = checked.data
        const deskExt = extensions[DESK_EXTENSION_NAMESPACE]
        if (deskExt) {
          if (deskExt.failClosed !== undefined) {
            if (typeof deskExt.failClosed === 'boolean') {
              failClosed = deskExt.failClosed
            } else {
              diagnostics.push({
                level: 'warning',
                scope: 'hooks',
                where: `${where}.extensions.${DESK_EXTENSION_NAMESPACE}.failClosed`,
                message: 'failClosed must be a boolean; ignored.',
              })
            }
          }
          for (const key of Object.keys(deskExt)) {
            if (key !== 'failClosed') {
              diagnostics.push({
                level: 'warning',
                scope: 'hooks',
                where: `${where}.extensions.${DESK_EXTENSION_NAMESPACE}.${key}`,
                message: `Unknown ${DESK_EXTENSION_NAMESPACE} option "${key}" was ignored.`,
              })
            }
          }
        }
      }

      hooks.push({
        event,
        index,
        command: cmd.command,
        args,
        failClosed,
        ...(extensions ? { extensions } : {}),
      })
    }
  }

  return { hooks, diagnostics }
}
