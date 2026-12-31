/**
 * The second value of a one-cell tile (planning#1696): the state of its device and beside it a
 * number, that of the `second` device where the widget names one, else the tile's own. Pure.
 */
import type { DeviceTile } from '@dominevo/types'
import { secondDeviceOf } from '@dominevo/types/client'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { rewritten } from '../../dashboards/model/tenths'
import { currentReading } from '../../dashboards/model/tile-reading'
import type { MapContext } from './context'
import type { Drawn } from './drawn'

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

/** `drawn` with its second value, where it is one cell that has a line for it. */
export function withReading(
  drawn: Drawn,
  { widget, size, stale, language }: MapContext,
  tile: DeviceTile,
  tileOf: (deviceId: number) => TileRead,
): Drawn {
  if (size.w !== 1 || size.h !== 1) return drawn
  if (drawn.kind !== 'base' && drawn.kind !== 'lock' && drawn.kind !== 'quick') return drawn
  if (tile.state === 'offline' || tile.state === 'unknown') return drawn
  const second = secondDeviceOf(widget)
  const found = second === undefined ? ownReading(tile) : secondReading(tile, tileOf(second), stale)
  if (found === null) return drawn
  const reading = {
    state: rewritten(found.state, language),
    value: rewritten(found.value, language),
  }
  // Its data is its own shape: spread apart, so that each kind keeps its own.
  if (drawn.kind === 'quick') return { kind: 'quick', data: { ...drawn.data, reading } }
  return { ...drawn, data: { ...drawn.data, reading } }
}
