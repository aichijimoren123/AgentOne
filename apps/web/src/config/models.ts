// Models the local server accepts. Keep in sync with MODELS in apps/server/src/types.ts.

export const MODELS = [
  {
    id: 'desk-mock',
    label: 'Desk Mock',
    description: 'Full replies with a results table',
  },
  {
    id: 'desk-mock-mini',
    label: 'Desk Mock Mini',
    description: 'Short, one-line replies',
  },
] as const

export type ModelId = (typeof MODELS)[number]['id']
export type ModelOption = (typeof MODELS)[number]

export const DEFAULT_MODEL: ModelId = 'desk-mock'

export function isModelId(value: unknown): value is ModelId {
  return MODELS.some((model) => model.id === value)
}

export function getModel(id: ModelId): ModelOption {
  return MODELS.find((model) => model.id === id) ?? MODELS[0]
}
