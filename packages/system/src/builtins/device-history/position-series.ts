/**
 * The series that say where a device was (D1250): every field of the `location` cap, and of
 * `presence`, whose states are the names of the places. Whose past they are, and when a reading of
 * them was true, matters more than for any other series, so both answers live here.
 */
import { POSITION_CAPS } from '@dominevo/types'
import { capSeriesKey } from './capture/cap-series-key.js'

const POSITION_PREFIXES: readonly string[] = POSITION_CAPS.map((cap) => capSeriesKey(cap, ''))

export function isPositionKey(key: string): boolean {
  return POSITION_PREFIXES.some((prefix) => key.startsWith(prefix))
}

/** When a position slice was written, by its own clock; `null` when it does not say. */
export function positionWrittenAt(slice: Readonly<Record<string, unknown>>): number | null {
  const at = slice['lastChangedAt']
  return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : null
}
