/**
 * The second value of a one-cell tile (planning#1696): the state of its device and beside it a
 * number, that of the `second` device where the widget names one, else the tile's own. Pure.
 */
import type { DeviceTile } from '@dominevo/types'
import type { TileRead } from '../../dashboards/data/page-tiles'
import { secondReadingOf } from '../../dashboards/model/second-reading'
import { rewritten } from '../../dashboards/model/tenths'
import type { MapContext } from './context'
import type { Drawn } from './drawn'

export type { TileReadingWords } from '../../dashboards/model/second-reading'

/** `drawn` with its second value, where it is one cell that has a line for it. */
export function withReading(
  drawn: Drawn,
  { widget, size, stale, language }: MapContext,
  tile: DeviceTile,
  tileOf: (deviceId: number) => TileRead,
): Drawn {
  if (size.w !== 1 || size.h !== 1) return drawn
  if (drawn.kind !== 'base' && drawn.kind !== 'lock' && drawn.kind !== 'quick') return drawn
  const found = secondReadingOf(widget, tile, { tileOf, stale })
  if (found === null) return drawn
  const reading = {
    state: rewritten(found.state, language),
    value: rewritten(found.value, language),
  }
  // Its data is its own shape: spread apart, so that each kind keeps its own.
  if (drawn.kind === 'quick') return { kind: 'quick', data: { ...drawn.data, reading } }
  return { ...drawn, data: { ...drawn.data, reading } }
}
