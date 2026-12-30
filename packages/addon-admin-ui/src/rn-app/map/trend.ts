/** A day of history as equally spaced samples. Pure. */
import type { DeviceHistoryQueryResult, DeviceHistorySeriesInfo } from '@dominevo/types'

export const TREND_SAMPLES = 48

export interface TrendQuestion {
  readonly info: Pick<DeviceHistorySeriesInfo, 'scope' | 'source'>
  readonly result: DeviceHistoryQueryResult
  readonly from: number
  readonly to: number
}

export interface TrendSamples {
  readonly samples: readonly (number | null)[]
  readonly low: number
  readonly high: number
}

/** How often each sample takes a share of its neighbours. */
const PASSES = 3

/**
 * Stairs made round: each sample a weighted mean of itself and its neighbours, so none leaves what was
 * read. The two ends and what is beside a gap stay.
 */
function rounded(samples: readonly (number | null)[]): readonly (number | null)[] {
  let line = samples
  for (let pass = 0; pass < PASSES; pass += 1) {
    line = line.map((one, at) => {
      const before = line[at - 1]
      const after = line[at + 1]
      if (one === null || before == null || after == null) return one
      return (before + 2 * one + after) / 4
    })
  }
  return line
}

/**
 * The mean of what fell in each slot. A reading of a capability is kept only when it changes, so it
 * holds until the next; an addon's series has no value where it recorded none. `null` = nothing at
 * all was measured in the day.
 */
export function trendOf({ info, result, from, to }: TrendQuestion): TrendSamples | null {
  const series = result.series.find(({ scope }) => scope === info.scope)
  const points = series?.points ?? []
  const held = info.source === 'cap'
  const slot = (to - from) / TREND_SAMPLES
  let last: number | null = held ? (series?.before?.value ?? null) : null
  let next = 0
  const samples = Array.from({ length: TREND_SAMPLES }, (_, at) => {
    const end = from + (at + 1) * slot
    const inside: number[] = []
    for (let one = points[next]; one && one.t < end; one = points[next]) {
      const value = one.twMean ?? one.mean ?? one.last
      if (value !== null) inside.push(value)
      if (held) last = one.last ?? value
      next += 1
    }
    if (inside.length === 0) return held ? last : null
    return inside.reduce((all, value) => all + value, 0) / inside.length
  })
  const known = samples.filter((one) => one !== null)
  if (known.length === 0 || points.length === 0) return null
  return { samples: rounded(samples), low: Math.min(...known), high: Math.max(...known) }
}
