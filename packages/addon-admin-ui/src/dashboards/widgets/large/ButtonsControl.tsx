/** What a device without a value to set can do, on buttons that fill the tile. */
import type { ReactNode } from 'react'
import type { LargeProps } from './BarControls'
import { actionsOf } from './large-form'
import { ActionPad } from './Pad'

/** Side by side in two cells. */
const MOST = 3

export function ButtonsControl({ tile, commands }: LargeProps): ReactNode {
  const actions = actionsOf(tile).slice(0, MOST)
  // A lock spells out what it does: two of its icons are easily taken for each other.
  const words = actions.length === 1 ? 'beside' : tile.guarded ? 'under' : undefined
  return (
    <div className="flex h-full gap-2">
      {actions.map((action, at) => (
        <ActionPad key={at} action={action} tile={tile} commands={commands} words={words} />
      ))}
    </div>
  )
}
