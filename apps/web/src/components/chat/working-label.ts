/** What the agent is doing between steps: writing out a tool call, which can take a while for a file, or thinking. */
export function workingLabel(preparingTool: string | null | undefined): string {
  if (preparingTool === 'write') return 'Writing a file'
  if (preparingTool === 'edit') return 'Preparing an edit'
  if (preparingTool === 'bash') return 'Preparing a command'
  return 'Thinking'
}
