import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { readStored, writeStored } from '@/lib/storage'

/** How the Changes tab draws diffs. Shared by every project; remembered across reloads. */
type ChangesPrefs = {
  layout: 'unified' | 'split'
  ignoreWhitespace: boolean
  wordWrap: boolean
  /** The changed-files tree on the right ("Show files"). */
  treeVisible: boolean
  set: (change: Partial<Omit<ChangesPrefs, 'set'>>) => void
}

export const useChangesPrefs = create<ChangesPrefs>()(
  persist(
    (set) => ({
      layout: 'unified',
      ignoreWhitespace: false,
      wordWrap: false,
      treeVisible: false,
      set: (change) => set(change),
    }),
    {
      name: 'agent-desk.changes.v1',
      storage: createJSONStorage(() => ({
        getItem: readStored,
        setItem: writeStored,
        removeItem: () => {},
      })),
      partialize: ({ layout, ignoreWhitespace, wordWrap, treeVisible }) => ({
        layout,
        ignoreWhitespace,
        wordWrap,
        treeVisible,
      }),
      version: 1,
    },
  ),
)
