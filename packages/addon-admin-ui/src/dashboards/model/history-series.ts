/** What of a history the hub keeps can be drawn. Pure. */
import type { DeviceHistorySeriesInfo } from '@dominevo/types'

export type DrawnSeries = DeviceHistorySeriesInfo & {
  readonly kind: 'gauge' | 'boolean' | 'enum'
}

/** Of the whole device, and not of one of its parts. */
export const isDrawnSeries = (one: DeviceHistorySeriesInfo): one is DrawnSeries =>
  one.scope === '' && (one.kind === 'gauge' || one.kind === 'boolean' || one.kind === 'enum')

/** The states in which nothing goes on. */
const AT_REST: ReadonlySet<string> = new Set([
  'false',
  'off',
  'none',
  'unknown',
  'unavailable',
  'closed',
  'disarmed',
  'docked',
  'idle',
  'Inactive',
  'locked',
  'not_home',
  'Ready',
  'silent',
  'standby',
])
export const statesAtRest = (states: readonly string[]): readonly string[] =>
  states.filter((state) => AT_REST.has(state))
