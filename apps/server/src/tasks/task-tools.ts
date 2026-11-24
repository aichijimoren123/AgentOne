import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent'
import type { TaskInput } from './task-store.ts'
import type { TaskDTO } from '../types.ts'
import { DEFAULT_TASK_TIMEOUT_MS, MAX_TASK_TIMEOUT_MS } from './tasks.ts'

export const taskToolNames = ['start_background_task']

const MAX_COMMAND = 4_000

/**
 * Lets the agent hand a long command (a test suite, a build, a deploy) to the desk and get on with the
 * conversation. It needs the user's approval like bash. When the command ends the chat is woken with
 * the exit code and the end of the output.
 */
export function taskToolsExtension({
  sessionId,
  start,
}: {
  sessionId: string
  start: (input: TaskInput) => TaskDTO | string
}) {
  const tool: ToolDefinition = {
    name: 'start_background_task',
    label: 'Background task',
    description: [
      'Run a shell command in the background in this project, for things that take a while (tests, builds, deploys, long scripts).',
      'It returns at once. When the command ends you are woken with its exit code and the end of its output, and decide whether to tell the user.',
      'The user approves it first. Prefer bash for anything quick.',
    ].join(' '),
    promptSnippet: 'Run a long command in the background and hear back when it ends',
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'The shell command, run with bash in the project folder.' },
        note: {
          type: 'string',
          description: 'What the user wants to know when it ends, in a sentence. You will read it then.',
        },
        timeoutMinutes: {
          type: 'integer',
          minimum: 1,
          maximum: MAX_TASK_TIMEOUT_MS / 60_000,
          description: `Stop it after this many minutes. Default ${DEFAULT_TASK_TIMEOUT_MS / 60_000}.`,
        },
      },
      required: ['command', 'note'],
      additionalProperties: false,
    },
    async execute(_id, params) {
      const { command, note, timeoutMinutes } = params as { command: string; note: string; timeoutMinutes?: number }
      if (!command.trim()) throw new Error('Give the command to run.')
      if (command.length > MAX_COMMAND)
        throw new Error(`Keep the command under ${MAX_COMMAND} characters; put long scripts in a file.`)
      if (!note.trim()) throw new Error('Say in note what the user wants to know when it ends.')
      const task = start({
        sessionId,
        command,
        note: note.trim().slice(0, 500),
        origin: 'agent',
        timeoutMs: timeoutMinutes ? timeoutMinutes * 60_000 : DEFAULT_TASK_TIMEOUT_MS,
      })
      if (typeof task === 'string') throw new Error(task)
      return {
        content: [
          {
            type: 'text' as const,
            text: `Started ${task.id}. You will be woken with the result when it ends; tell the user it is running.`,
          },
        ],
        details: undefined,
      }
    },
  }
  return (pi: ExtensionAPI) => pi.registerTool(tool)
}
