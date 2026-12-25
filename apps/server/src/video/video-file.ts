import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join, resolve } from 'node:path'

/** What one request carries. Measured through magpie: 50 MB takes about a minute. The same as an upload's limit. */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024
/** macOS's own converter: cuts a part out and makes a big file smaller, with nothing to install. */
const AVCONVERT = '/usr/bin/avconvert'
/** Tried in turn until the file fits. A screen recording stays readable at the first. */
const SHRINK_PRESETS = ['Preset1280x720', 'Preset640x480']

/** The formats Gemini documents. */
const TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mpeg': 'video/mpeg',
  '.mpg': 'video/mpg',
  '.avi': 'video/avi',
  '.wmv': 'video/wmv',
  '.flv': 'video/x-flv',
  '.3gp': 'video/3gpp',
}
const CONVERTIBLE = new Set(['.mp4', '.m4v', '.mov'])

export type VideoRange = { start?: number; end?: number }
export type PreparedVideo = {
  data: string
  mimeType: string
  /** The file sent is only the asked part, so its clock starts at `range.start`. */
  cut: boolean
}
/** Converts `source` to an MP4 at `target`; rejects when it cannot. */
export type ConvertVideo = (
  input: { source: string; target: string; preset: string } & VideoRange,
  signal: AbortSignal | undefined,
) => Promise<void>

export function resolveVideoPath(cwd: string, path: string): string {
  const raw = path.trim()
  if (raw === '~' || raw.startsWith('~/')) return join(homedir(), raw.slice(1))
  return isAbsolute(raw) ? raw : resolve(cwd, raw)
}

/** Reads a video for one request: cut to the range where this machine can, and made smaller when it is too big. */
export async function prepareVideo(
  file: string,
  range: VideoRange,
  signal: AbortSignal | undefined,
  {
    convert = systemConverter(),
    maxBytes = MAX_VIDEO_BYTES,
  }: { convert?: ConvertVideo | null; maxBytes?: number } = {},
): Promise<PreparedVideo> {
  const name = basename(file)
  const stats = existsSync(file) ? statSync(file) : null
  if (!stats?.isFile()) throw new Error(`There is no file at ${file}.`)
  if (stats.size === 0) throw new Error(`${name} is empty.`)
  const extension = extname(file).toLowerCase()
  const mimeType = TYPES[extension]
  if (!mimeType) {
    throw new Error(`${name} is not a video this tool can send. It takes ${Object.keys(TYPES).join(', ')}.`)
  }

  const ranged = range.start !== undefined || range.end !== undefined
  const tooBig = stats.size > maxBytes
  if ((ranged || tooBig) && convert && CONVERTIBLE.has(extension)) {
    const dir = mkdtempSync(join(tmpdir(), 'agent-desk-video-'))
    try {
      for (const preset of SHRINK_PRESETS) {
        const target = join(dir, `${preset}.mp4`)
        try {
          await convert({ source: file, target, preset, ...range }, signal)
        } catch (error) {
          signal?.throwIfAborted()
          // The whole file can still go, with the range asked for in words.
          if (!tooBig) break
          throw new Error(`Could not make ${name} small enough to send: ${message(error)}`)
        }
        if (statSync(target).size > maxBytes) continue
        return { data: readFileSync(target).toString('base64'), mimeType: 'video/mp4', cut: ranged }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }
  if (tooBig) {
    throw new Error(
      `${name} is too big: at most ${Math.round(maxBytes / 1024 / 1024)} MB goes in one request. Pass start and end to watch a shorter part, or make the file smaller first.`,
    )
  }
  return { data: readFileSync(file).toString('base64'), mimeType, cut: false }
}

function systemConverter(): ConvertVideo | null {
  return process.platform === 'darwin' && existsSync(AVCONVERT) ? avconvert : null
}

const avconvert: ConvertVideo = ({ source, target, preset, start, end }, signal) =>
  new Promise((done, fail) => {
    const args = ['--source', source, '--output', target, '--preset', preset, '--replace']
    if (start !== undefined) args.push('--start', String(start))
    if (end !== undefined) args.push('--duration', String(end - (start ?? 0)))
    const child = spawn(AVCONVERT, args, { stdio: ['ignore', 'ignore', 'pipe'], signal })
    let said = ''
    child.stderr.on('data', (chunk: Buffer) => {
      if (said.length < 2_000) said += chunk.toString()
    })
    child.on('error', fail)
    child.on('close', (code) => {
      if (code === 0 && existsSync(target) && statSync(target).size > 0) done()
      else fail(new Error(said.trim().split('\n')[0] || `avconvert stopped with code ${code}.`))
    })
  })

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
