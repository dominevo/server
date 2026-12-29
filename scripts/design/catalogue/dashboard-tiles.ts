/** The devices of the samples that the demo dashboards do not have. Invented, like them. */
import {
  lampOn,
  reading,
} from '../../../packages/addon-admin-ui/src/dashboards/__fixtures__/tiles.js'
import type { DeviceTile } from '../../../packages/types/src/index.js'
import { BATTERY_DEVICE, CARD_DEVICE } from './dashboard-samples.js'

/** The light with a whole card, and those the list of the lights that are on names. */
const LAMPS: readonly DeviceTile[] = [
  lampOn(CARD_DEVICE, 'Porch lamp'),
  lampOn(143, 'Path light'),
  lampOn(141, 'Ceiling light'),
  lampOn(111, 'Reading lamp'),
  lampOn(142, 'Desk lamp'),
]
const BATTERY: DeviceTile = {
  ...reading(BATTERY_DEVICE, 'humidity', 'Garden sensor', '12%'),
  role: 'battery',
  icon: 'battery-low',
}

export const CATALOGUE_TILES: ReadonlyMap<number, DeviceTile> = new Map(
  [...LAMPS, BATTERY].map((tile) => [tile.authority, tile]),
)
