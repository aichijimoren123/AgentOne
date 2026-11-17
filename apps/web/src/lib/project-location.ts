/** Where a project's folder is: the path, prefixed with its SSH host when it is not on the server machine. */
export function projectLocation(project: { workspacePath: string; host: string | null }) {
  return project.host ? `${project.host}:${project.workspacePath}` : project.workspacePath
}
