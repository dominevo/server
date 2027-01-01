/**
 * The second value of a one-cell tile (planning#1696): the state of its device and beside it a
 * number, that of the `second` device where the widget names one, else the tile's own. Pure.
 */
import type { DeviceTile } from '@dominevo/types'
import { type DashboardWidget, secondDeviceOf } from '@dominevo/types/client'
import type { TileRead } from '../data/page-tiles'
import { currentReading } from './tile-reading'

export interface TileReadingWords {
  /** Empty for a device that has no state of its own. */
  readonly state: string
  readonly value: string
}

const NONE = '—'
const HAS_DIGIT = /\d/

const wordOf = (text: string): string => (text === NONE ? '' : text)

/** The tile's own: only where it has both a word for its state and a number. */
function ownReading(tile: DeviceTile): TileReadingWords | null {
  const value = wordOf(tile.value?.text ?? '')
  const state = wordOf(tile.stateText.text)
  // A thermostat says its temperatures already; a state that is a number is not a word for it.
  if (tile.thermal || !HAS_DIGIT.test(value) || state === '' || HAS_DIGIT.test(state)) return null
  return { state, value }
}

/** Never a number from before, or of a device nobody can read now. */
function secondReading(
  tile: DeviceTile,
  second: TileRead,
  stale: boolean,
): TileReadingWords | null {
  if (stale || second.status !== 'ok') return null
  const value = wordOf(currentReading(second.tile) ?? '')
  if (value === '' || second.tile.state === 'offline') return null
  return { state: tile.kind === 'event-emitter' ? '' : wordOf(tile.stateText.text), value }
}

export interface ReadingSources {
  readonly tileOf: (deviceId: number) => TileRead
  /** The tiles are from before. */
  readonly stale: boolean
}

/** `null` where there is nothing to put beside the state, and for a device nobody knows the state of. */
export function secondReadingOf(
  widget: DashboardWidget,
  tile: DeviceTile,
  { tileOf, stale }: ReadingSources,
): TileReadingWords | null {
  if (tile.state === 'offline' || tile.state === 'unknown') return null
  const second = secondDeviceOf(widget)
  return second === undefined ? ownReading(tile) : secondReading(tile, tileOf(second), stale)
}
