/** How many lines the name of a tile takes: two while they fit the tile with what stands under them. */
import type { GridSize } from '../../dashboards/model/layout'
import { tileHeight } from './grid'

/** A line of words over the size of its letters. */
const LINE = 1.3

interface NameRoom {
  /** The size of the letters of the name. */
  readonly name: number
  /** Those of the lines under it, added up. */
  readonly under: number
  /** What is left free above and below, together. */
  readonly gap: number
}

export function nameLinesIn(
  size: GridSize,
  fontScale: number,
  { name, under, gap }: NameRoom,
): 1 | 2 {
  return (2 * name + under) * LINE * fontScale + gap <= tileHeight(size, fontScale) ? 2 : 1
}
