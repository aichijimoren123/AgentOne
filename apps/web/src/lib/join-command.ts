/** The command to run on a machine that should join this hub. */
export function joinCommand() {
  return `bun apps/server/src/index.ts terminal join ${window.location.origin}`
}
