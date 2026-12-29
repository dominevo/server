/**
 * The sizes the whole card of a device is drawn at (planning#1695). It is known only by what the device
 * is, before anything of it is read, so it starts with the room of what such a device usually shows;
 * what shows more scrolls. Measured in the browser: a card is as tall on a phone as on a computer.
 */
import type { DeviceTile, TileKind } from '@dominevo/types'
import type { GridSize } from './layout'
import type { StyleScale } from './size-scale'

const USUAL_ROWS = 4
/** All of a phone. */
const NARROW = 4
/** Half of a computer. */
const WIDE = 6

/** The rows the card needs, for what does not fit the usual ones. */
const ROWS: Readonly<Partial<Record<TileKind, number>>> = {
  action: 3,
  image: 3,
  notifier: 3,
  climate: 5,
  cover: 5,
  'event-emitter': 5,
  fan: 5,
  heater: 5,
  light: 5,
  'pet-fountain': 5,
  siren: 5,
  switch: 5,
  'water-heater': 5,
  appliance: 6,
  'heat-pump': 6,
  media: 6,
  // The flows of a whole house, its totals and the charts of the day.
  energy: 11,
}
/** What a station measures, all of it. */
const STATION_ROWS = 7

/**
 * One row less, what it needs, one row more, and wide: always one that fits a phone. A card of the usual
 * rows or fewer has no row to spare: with one less the modes of an alarm would be out of sight.
 */
function scaleOfRows(rows: number): StyleScale {
  const heights = [...(rows > USUAL_ROWS ? [rows - 1] : []), rows, rows + 1]
  return {
    sizes: [...heights.map((h) => ({ w: NARROW, h })), { w: WIDE, h: rows }],
    start: { w: NARROW, h: rows },
  }
}

export function cardScaleOf({ kind, role }: Pick<DeviceTile, 'kind' | 'role'>): StyleScale {
  const isStation = kind === 'weather' && role === 'station'
  const scale = scaleOfRows(isStation ? STATION_ROWS : (ROWS[kind] ?? USUAL_ROWS))
  // Its charts are of a whole day: it starts wide where there is room.
  return kind === 'energy' ? { ...scale, start: { w: WIDE, h: ROWS.energy ?? USUAL_ROWS } } : scale
}

/** Those of every device: for a widget whose device is not read. */
export const CARD_SIZES: readonly GridSize[] = [
  ...new Set([USUAL_ROWS, STATION_ROWS, ...Object.values(ROWS)]),
]
  .toSorted((a, b) => a - b)
  .flatMap((rows) => scaleOfRows(rows).sizes)
  .filter(({ w, h }, at, all) => all.findIndex((one) => one.w === w && one.h === h) === at)
