import { useCallback, useState } from 'react'
import { readStored, writeStored } from '@/lib/storage'
import type { PhoneGroupBy } from './session-list-view'

export const PHONE_SESSION_PREFS_KEY = 'agent-desk.phone.session-list'

export type PhoneSessionPrefs = {
  groupBy: PhoneGroupBy
  showWorkspace: boolean
  showUpdated: boolean
}

const DEFAULTS: PhoneSessionPrefs = {
  groupBy: 'status',
  showWorkspace: true,
  showUpdated: true,
}

function isGroupBy(value: unknown): value is PhoneGroupBy {
  return value === 'status' || value === 'workspace' || value === 'none'
}

/** The last Customize choice on this browser. Missing or broken storage falls back to the defaults. */
export function readPhoneSessionPrefs(): PhoneSessionPrefs {
  const raw = readStored(PHONE_SESSION_PREFS_KEY)
  if (!raw) return DEFAULTS
  try {
    const parsed = JSON.parse(raw) as Partial<PhoneSessionPrefs>
    return {
      groupBy: isGroupBy(parsed.groupBy) ? parsed.groupBy : DEFAULTS.groupBy,
      showWorkspace: parsed.showWorkspace !== false,
      showUpdated: parsed.showUpdated !== false,
    }
  } catch {
    return DEFAULTS
  }
}

/** Remember group-by and which row details show. Sort stays "recently updated"; it is the only order. */
export function usePhoneSessionPrefs() {
  const [prefs, setPrefs] = useState(readPhoneSessionPrefs)
  const update = useCallback((partial: Partial<PhoneSessionPrefs>) => {
    setPrefs((current) => {
      const next = { ...current, ...partial }
      writeStored(PHONE_SESSION_PREFS_KEY, JSON.stringify(next))
      return next
    })
  }, [])
  return { prefs, update }
}
