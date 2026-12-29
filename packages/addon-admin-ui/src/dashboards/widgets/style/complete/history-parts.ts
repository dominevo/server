/** Which of the readings the hub keeps of a device are drawn, the one that is most about it first. Pure. */
import {
  CAP_VOCABULARY_BY_NAME,
  type DeviceHistorySeriesInfo,
  type DeviceTile,
} from '@dominevo/types'
import { parseCapKey } from '@dominevo/ui-library'

/** Of the health of a device, and not of what it is for. */
const OF_HEALTH: ReadonlySet<string> = new Set([
  'battery',
  'connectivity',
  'device-status',
  'do-not-disturb',
  'low-power-sleep',
  'network-link',
  'power-supply',
])
/** What is measured is what these are for; of everything else it is the state. */
const MEASURES: ReadonlySet<DeviceTile['kind']> = new Set([
  'climate',
  'water-heater',
  'sensor-measurement',
  'weather',
  'energy',
  'heat-pump',
])

export type DrawnSeries = DeviceHistorySeriesInfo & {
  readonly kind: 'gauge' | 'boolean' | 'enum'
}
/** Of the whole device, and not of one of its parts. */
export const isDrawnSeries = (one: DeviceHistorySeriesInfo): one is DrawnSeries =>
  one.scope === '' && (one.kind === 'gauge' || one.kind === 'boolean' || one.kind === 'enum')

const LAST = Number.MAX_SAFE_INTEGER

const capOf = ({ key }: DeviceHistorySeriesInfo): string | null => parseCapKey(key)?.cap ?? null
/** The vocabulary lists what a device is for first. */
const CAPS = new Map(Object.keys(CAP_VOCABULARY_BY_NAME).map((cap, at) => [cap, at]))
const orderOf = (one: DeviceHistorySeriesInfo): number => CAPS.get(capOf(one) ?? '') ?? LAST

/** `shownKey`: the reading the value of the tile is of. */
export function historiesOf(
  tile: DeviceTile,
  list: readonly DeviceHistorySeriesInfo[],
  shownKey: string | null,
): readonly DrawnSeries[] {
  const all = list.filter(isDrawnSeries)
  const own = all.filter((one) => {
    const cap = capOf(one)
    return cap !== null && !OF_HEALTH.has(cap)
  })
  const measures = MEASURES.has(tile.kind)
  const rankOf = (one: DrawnSeries): number => {
    if (one.key === shownKey) return 0
    return (one.kind === 'gauge') === measures ? 1 : 2
  }
  // A device of which only its health is kept is drawn by that.
  return (own.length > 0 ? own : all).toSorted(
    (a, b) => rankOf(a) - rankOf(b) || orderOf(a) - orderOf(b),
  )
}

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
