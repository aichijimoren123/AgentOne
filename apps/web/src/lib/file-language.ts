/** The highlighter language for a file, by its name. `null` shows it as plain text. */

const BY_NAME: Record<string, string> = {
  dockerfile: 'dockerfile',
  makefile: 'bash',
  '.gitignore': 'bash',
  '.prettierignore': 'bash',
  '.dockerignore': 'bash',
  '.npmrc': 'ini',
  '.editorconfig': 'ini',
  '.git-blame-ignore-revs': 'bash',
  'bun.lock': 'json',
}

const BY_EXTENSION: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  json: 'json',
  jsonc: 'json',
  json5: 'json',
  md: 'markdown',
  mdx: 'markdown',
  css: 'css',
  scss: 'scss',
  less: 'less',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'xml',
  yml: 'yaml',
  yaml: 'yaml',
  toml: 'toml',
  ini: 'ini',
  cfg: 'ini',
  conf: 'ini',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  go: 'go',
  java: 'java',
  kt: 'kotlin',
  swift: 'swift',
  php: 'php',
  c: 'c',
  h: 'c',
  cc: 'cpp',
  cpp: 'cpp',
  hpp: 'cpp',
  sql: 'sql',
  diff: 'diff',
  patch: 'diff',
  vue: 'vue',
  svelte: 'svelte',
}

export function baseName(path: string) {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** The folder part of a relative path, `''` at the project root. */
export function dirName(path: string) {
  const slash = path.lastIndexOf('/')
  return slash < 0 ? '' : path.slice(0, slash)
}

export function languageForFile(path: string): string | null {
  const name = baseName(path).toLowerCase()
  if (name in BY_NAME) return BY_NAME[name]!
  if (name === '.env' || name.startsWith('.env.')) return 'dotenv'
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return null
  return BY_EXTENSION[name.slice(dot + 1)] ?? null
}
