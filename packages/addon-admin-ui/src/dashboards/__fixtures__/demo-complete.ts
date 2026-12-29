/** The whole card of a device of each kind, at every size of it, for the screenshots (`?dashboards=complete`;
 * `&sizes=start`: at its first size only; `&of=240,241`: only these devices). */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardContent } from '@dominevo/types/client'
import { cardScaleOf } from '../model/card-scales'
import type { GridSize } from '../model/layout'
import { ACROSS, COLUMNS, packed, pageOf, type PlacedSection, type Wanted } from './demo-styles'

const COMPLETE = [
  240, 241, 243, 242, 244, 247, 248, 250, 273, 249, 268, 269, 270, 271, 272, 246, 267, 252, 274,
  275, 276, 277, 278, 279,
]
const cardSizesOf = (tile: DeviceTile, fits: (size: GridSize) => boolean): readonly Wanted[] =>
  cardScaleOf(tile)
    .sizes.filter(fits)
    .map((size): Wanted => [tile.authority, 'full', size])

/** `start`: each only at the size it starts at. */
export function completeHome(tiles: readonly DeviceTile[], start: boolean): DashboardContent {
  const shown = COMPLETE.flatMap((id) => tiles.filter(({ authority }) => authority === id))
  const wanted = (tile: DeviceTile, fits: (size: GridSize) => boolean): readonly Wanted[] =>
    start
      ? [[tile.authority, 'full', { ...cardScaleOf(tile).start, w: COLUMNS }]]
      : cardSizesOf(tile, fits)
  const sections: readonly PlacedSection[] = shown.map((tile, at) => ({
    id: `stylesc${String(at).padStart(2, '0')}`,
    title: tile.name,
    placed: packed(
      `stc${String(at).padStart(2, '0')}`,
      wanted(tile, ({ w }) => w <= COLUMNS),
    ),
  }))
  const wide = packed(
    'stc98',
    (start ? shown.slice(0, 1) : shown).flatMap((tile) =>
      cardSizesOf(tile, ({ w }) => w > COLUMNS),
    ),
    COLUMNS * ACROSS,
  )
  return {
    title: 'Home',
    icon: 'house',
    pages: [
      pageOf('stylecrd', 'Complete', sections, { id: 'stylesc98', title: 'Wide', placed: wide }),
    ],
  }
}
