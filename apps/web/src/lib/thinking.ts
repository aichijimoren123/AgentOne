import type { ModelOption, ThinkingLevel } from '@/types'

/** pi's thinking levels, mildest first. */
export const THINKING_LEVELS: readonly ThinkingLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

const LABELS: Record<ThinkingLevel, string> = {
  off: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
  max: 'Max',
}

const DESCRIPTIONS: Record<ThinkingLevel, string> = {
  off: 'Answers right away, without thinking',
  minimal: 'A brief thought before answering',
  low: 'Quick replies, light thinking',
  medium: 'Balanced for most tasks',
  high: 'Thinks longer on hard problems',
  xhigh: 'Thinks even longer on tough problems',
  max: 'The most thinking, and the longest wait',
}

export function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === 'string' && (THINKING_LEVELS as readonly string[]).includes(value)
}

export function thinkingLabel(level: ThinkingLevel) {
  return LABELS[level]
}

/** What a level is for, in a line under its name. */
export function thinkingDescription(level: ThinkingLevel) {
  return DESCRIPTIONS[level]
}

/** Levels the model offers; empty when it does not reason (nothing to choose). */
export function thinkingLevelsOf(model: ModelOption | undefined): ThinkingLevel[] {
  const levels = model?.thinkingLevels ?? []
  return levels.length > 1 ? levels : []
}

/** pi's rule: the requested level, else the next stronger one the model takes, else the next milder one. */
export function clampThinkingLevel(model: ModelOption | undefined, level: ThinkingLevel): ThinkingLevel {
  const levels = model?.thinkingLevels
  if (!levels?.length) return level
  if (levels.includes(level)) return level
  const index = THINKING_LEVELS.indexOf(level)
  for (let i = index; i < THINKING_LEVELS.length; i++)
    if (levels.includes(THINKING_LEVELS[i])) return THINKING_LEVELS[i]
  for (let i = index - 1; i >= 0; i--) if (levels.includes(THINKING_LEVELS[i])) return THINKING_LEVELS[i]
  return levels[0]
}
