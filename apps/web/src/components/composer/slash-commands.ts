import { useEffect, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import * as api from '@/api/endpoints'
import type { ContextUsage, SlashCommand } from '@/types'

export type SlashGroup = 'Commands' | 'Prompts' | 'Skills'

/** One row of the slash menu: a desk action, or a pi skill / prompt template to type into the box. */
export type SlashItem = {
  id: string
  /** What follows the slash, matched against the typed query. */
  trigger: string
  label: string
  description: string
  /** Arguments a prompt template expects, such as `<file>`. */
  hint?: string | null
  icon: LucideIcon
  group: SlashGroup
  /** Set when the item cannot run right now; choosing it shows this instead. */
  disabledReason?: string | null
  action: { type: 'run'; run: () => void | Promise<void> } | { type: 'insert'; text: string }
}

/** The draft is a bare `/query` (no spaces yet), so the menu should be offering commands. */
export function slashQuery(draft: string) {
  const match = /^\/(\S*)$/.exec(draft)
  return match ? match[1] : null
}

/** Prefix matches first, then substring matches on the name, then on the description. */
export function filterSlashItems(items: SlashItem[], query: string) {
  const needle = query.trim().toLowerCase()
  if (!needle) return items
  const scored: { item: SlashItem; score: number; index: number }[] = []
  items.forEach((item, index) => {
    const trigger = item.trigger.toLowerCase()
    const label = item.label.toLowerCase()
    const bare = trigger.startsWith('skill:') ? trigger.slice(6) : trigger
    let score = -1
    if (trigger.startsWith(needle) || bare.startsWith(needle) || label.startsWith(needle)) score = 0
    else if (trigger.includes(needle) || label.includes(needle)) score = 1
    else if (item.description.toLowerCase().includes(needle)) score = 2
    if (score >= 0) scored.push({ item, score, index })
  })
  return scored.sort((a, b) => a.score - b.score || a.index - b.index).map(({ item }) => item)
}

/** Splits a list into its groups, keeping the list's order, so headings can be drawn between them. */
export function groupSlashItems(items: SlashItem[]) {
  const groups: { label: SlashGroup; items: SlashItem[] }[] = []
  for (const item of items) {
    const last = groups.at(-1)
    if (last?.label === item.group) last.items.push(item)
    else groups.push({ label: item.group, items: [item] })
  }
  return groups
}

const cache = new Map<string, SlashCommand[]>()

/**
 * pi's skills and prompt templates for a project, fetched each time the menu opens (files may have
 * changed) and cached so reopening shows the last list right away.
 */
export function usePiCommands(projectId: string | null, open: boolean) {
  const [commands, setCommands] = useState<{ projectId: string; list: SlashCommand[] } | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!open || !projectId) return
    let cancelled = false
    setLoading(!cache.has(projectId))
    api
      .listCommands(projectId)
      .then((list) => {
        cache.set(projectId, list)
        if (!cancelled) setCommands({ projectId, list })
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, projectId])

  const list =
    projectId === null ? [] : commands?.projectId === projectId ? commands.list : (cache.get(projectId) ?? [])
  return { commands: list, loading }
}

/**
 * How full the active chat's context is. Fetched for each chat and model, and again whenever `version` changes:
 * the composer bumps it when a turn ends, the slash menu opens, or the meter's details open.
 */
export function useContextUsage(sessionId: string | null, model: string | null, version: unknown) {
  const [usage, setUsage] = useState<{ sessionId: string; value: ContextUsage | null } | null>(null)

  useEffect(() => {
    if (!sessionId) return
    let cancelled = false
    api
      .getContextUsage(sessionId, model)
      .then((value) => {
        if (!cancelled) setUsage({ sessionId, value })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [sessionId, model, version])

  return sessionId && usage?.sessionId === sessionId ? usage.value : null
}
