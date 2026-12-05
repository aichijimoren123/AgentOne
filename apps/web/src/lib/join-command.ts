/** The command to run on a machine that should bind to this hub. */
export function joinCommand(code?: string, hubUrl = window.location.origin) {
  const base = `bun apps/server/src/index.ts terminal join ${hubUrl}`
  return code ? `${base} --code ${code}` : base
}
