/** The whole card of a device of each kind, at every size of it, for the screenshots (`?dashboards=complete`). */
import type { DeviceTile } from '@dominevo/types'
import type { DashboardContent } from '@dominevo/types/client'
import { cardScaleOf } from '../model/card-scales'
import type { GridSize } from '../model/layout'
import {
  ACROSS,
  COLUMNS,
  packed,
  pageOf,
  type PlacedSection,
  STYLE_TILES,
  type Wanted,
} from './demo-styles'

const COMPLETE = [240, 267, 244, 247, 248, 243, 242, 241, 249, 246, 250, 252]
const cardSizesOf = (tile: DeviceTile, fits: (size: GridSize) => boolean): readonly Wanted[] =>
  cardScaleOf(tile)
    .sizes.filter(fits)
    .map((size): Wanted => [tile.authority, 'full', size])
const COMPLETE_TILES = COMPLETE.flatMap((id) =>
  STYLE_TILES.filter(({ authority }) => authority === id),
)
const COMPLETE_SECTIONS: readonly PlacedSection[] = COMPLETE_TILES.map((tile, at) => ({
  id: `stylesc${String(at).padStart(2, '0')}`,
  title: tile.name,
  placed: packed(
    `stc${String(at).padStart(2, '0')}`,
    cardSizesOf(tile, ({ w }) => w <= COLUMNS),
  ),
}))
const COMPLETE_WIDE = packed(
  'stc98',
  COMPLETE_TILES.flatMap((tile) => cardSizesOf(tile, ({ w }) => w > COLUMNS)),
  COLUMNS * ACROSS,
)

export const DEMO_COMPLETE: DashboardContent = {
  title: 'Home',
  icon: 'house',
  pages: [
    pageOf('stylecrd', 'Complete', COMPLETE_SECTIONS, {
      id: 'stylesc98',
      title: 'Wide',
      placed: COMPLETE_WIDE,
    }),
  ],
}
