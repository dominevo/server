/** The samples of a chart: the history of one reading in equal slots of its window. Pure. */
import type {
  DeviceHistoryQueryPoint,
  DeviceHistoryQueryResult,
  DeviceHistorySeriesInfo,
} from '@dominevo/types'

export interface ChartQuestion {
  readonly info: Pick<DeviceHistorySeriesInfo, 'scope' | 'source'>
  readonly result: DeviceHistoryQueryResult
  readonly from: number
  readonly to: number
  readonly slots: number
}

export interface Chart {
  /** `null` = nothing is known of that stretch, never zero. */
  readonly samples: readonly (number | null)[]
  /** The lowest and highest reading, not only of the means the line is made of. */
  readonly low: number
  readonly high: number
}

interface Slot {
  readonly mean: number
  readonly low: number
  readonly high: number
}

const valueOf = (point: DeviceHistoryQueryPoint): number | null =>
  point.twMean ?? point.mean ?? point.last

const flat = (value: number): Slot => ({ mean: value, low: value, high: value })

const slotOf = (points: readonly DeviceHistoryQueryPoint[]): Slot | null => {
  const known = points.flatMap((one) => {
    const value = valueOf(one)
    return value === null ? [] : [{ value, low: one.min, high: one.max }]
  })
  if (known.length === 0) return null
  return {
    mean: known.reduce((all, one) => all + one.value, 0) / known.length,
    low: Math.min(...known.map((one) => one.low)),
    high: Math.max(...known.map((one) => one.high)),
  }
}

/**
 * A reading of a capability is kept only when it changes, so it holds until the next; a series of an
 * addon has no value where it recorded none. The slot of the lowest reading and that of the highest
 * show that reading, so the line reaches what is written beside it. `null` = nothing was measured.
 */
export function chartOf({ info, result, from, to, slots }: ChartQuestion): Chart | null {
  const series = result.series.find(({ scope }) => scope === info.scope)
  const points = series?.points ?? []
  const held = info.source === 'cap'
  const width = (to - from) / slots
  let last = held ? (series?.before?.value ?? null) : null
  let next = 0
  const read = Array.from({ length: slots }, (_, at): Slot | null => {
    const end = from + (at + 1) * width
    const inside: DeviceHistoryQueryPoint[] = []
    for (let one = points[next]; one && one.t < end; one = points[next]) {
      inside.push(one)
      next += 1
    }
    const newest = inside.at(-1)
    if (held && newest) last = newest.last ?? valueOf(newest)
    return slotOf(inside) ?? (held && !newest && last !== null ? flat(last) : null)
  })
  const known = read.filter((one) => one !== null)
  if (known.length === 0) return null
  const low = Math.min(...known.map((one) => one.low))
  const high = Math.max(...known.map((one) => one.high))
  const lowest = read.findIndex((one) => one?.low === low)
  const highest = read.findIndex((one) => one?.high === high)
  const samples = read.map((one, at) => {
    if (one === null) return null
    if (at === highest) return high
    return at === lowest ? low : one.mean
  })
  return { samples, low, high }
}
