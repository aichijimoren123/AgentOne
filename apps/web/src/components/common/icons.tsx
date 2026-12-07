import { createLucideIcon } from 'lucide-react'

/*
 * Glyphs for the composer's two end circles. Lucide's Plus and ArrowUp only span 14 of their 24 units, which
 * reads as a speck inside a 24px circle. These draw the same shapes across 17, so they read at the same
 * icon size without scaling the stroke. Built with createLucideIcon, so they take the same props and refs.
 */

/** A plus whose arms reach 3.5 units from the edges (Lucide's Plus stops at 5). */
export const PlusLarge = createLucideIcon('plus-large', [
  ['path', { d: 'M12 3.5v17', key: 'v' }],
  ['path', { d: 'M3.5 12h17', key: 'h' }],
])

/** An up arrow with a 17-unit shaft and a wider head (Lucide's ArrowUp spans 14). */
export const ArrowUpLarge = createLucideIcon('arrow-up-large', [
  ['path', { d: 'M12 20.5v-17', key: 'shaft' }],
  ['path', { d: 'm4.5 11 7.5-7.5 7.5 7.5', key: 'head' }],
])
