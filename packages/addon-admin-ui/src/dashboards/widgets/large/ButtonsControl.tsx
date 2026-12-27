/** What a device without a value to set can do, on buttons that fill the tile. */
import { cn } from '@dominevo/ui-library'
import type { ReactNode } from 'react'
import type { LargeProps } from './BarControls'
import { padCount, TilePads } from './TilePads'

/** Side by side in two cells; more of them take two rows. */
const MOST_IN_ROW = 3

export function ButtonsControl({ tile, commands }: LargeProps): ReactNode {
  const count = padCount(tile)
  // A lock spells out what it does: two of its icons are easily taken for each other.
  const words = count === 1 ? 'beside' : tile.guarded ? 'under' : undefined
  return (
    <div
      className={cn('h-full gap-2', count > MOST_IN_ROW ? 'grid auto-rows-fr grid-cols-2' : 'flex')}
    >
      <TilePads tile={tile} commands={commands} words={words} />
    </div>
  )
}
