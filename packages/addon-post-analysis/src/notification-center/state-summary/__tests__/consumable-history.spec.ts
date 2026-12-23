/**
 * What the level history says about one consumable (planning#1498): the moment
 * it reached empty (a stored value that ROUNDS to 0 percent) and the last
 * clear rise of the level.
 */
import { describe, expect, it } from 'vitest'
import {
  consumableHistoryFacts,
  type NcLevelSample,
  type NcLevelSeries,
} from '../consumable-history.js'

const H = 3_600_000
const T0 = 1_000 * H
const at = (hours: number, value: number): NcLevelSample => ({ t: T0 + hours * H, value })
const NOW = T0 + 7 * 24 * H
const series = (samples: readonly NcLevelSample[], before: NcLevelSample | null = null) =>
  ({ samples, before }) satisfies NcLevelSeries

describe('emptySince', () => {
  it('is the first point of the trailing run that rounds to 0 percent (60 → 2.4 → 0.1)', () => {
    const recent = series([at(0, 60), at(10, 2.4), at(12, 0.1)])
    expect(
      consumableHistoryFacts({ recent, older: null, recentFromMs: T0, nowMs: NOW }).emptySince,
    ).toBe(T0 + 12 * H)
  })

  it('stays at the start of the run when it keeps reporting empty', () => {
    const recent = series([at(0, 60), at(12, 0.1), at(14, 0), at(20, 0.2)])
    expect(
      consumableHistoryFacts({ recent, older: null, recentFromMs: T0, nowMs: NOW }).emptySince,
    ).toBe(T0 + 12 * H)
  })

  it('is unknown when the newest point is not empty (the history disagrees with the item)', () => {
    const recent = series([at(0, 60), at(12, 0.1), at(14, 2.4)])
    expect(
      consumableHistoryFacts({ recent, older: null, recentFromMs: T0, nowMs: NOW }).emptySince,
    ).toBe(undefined)
  })

  it('is unknown when the run reaches back to the value held before the window', () => {
    const recent = series([at(5, 0.1)], at(-30, 0))
    expect(
      consumableHistoryFacts({ recent, older: null, recentFromMs: T0, nowMs: NOW }).emptySince,
    ).toBe(undefined)
  })

  it('is unknown when the run starts at the first reading anyone knows (the older ones were purged)', () => {
    const recent = series([at(5, 0.1), at(6, 0)])
    expect(consumableHistoryFacts({ recent, older: null, recentFromMs: T0, nowMs: NOW })).toEqual(
      {},
    )
  })

  it('is dated when a rollup bucket before the first raw reading proves the level was not empty', () => {
    const older = series([at(-40, 60), at(-30, 55)])
    const recent = series([at(5, 0.1), at(6, 0)])
    expect(consumableHistoryFacts({ recent, older, recentFromMs: T0, nowMs: NOW }).emptySince).toBe(
      T0 + 5 * H,
    )
  })

  it('reaches back into the rollup when it was already empty there', () => {
    const older = series([at(-40, 60), at(-30, 0)])
    const recent = series([at(5, 0.1), at(6, 0)])
    expect(consumableHistoryFacts({ recent, older, recentFromMs: T0, nowMs: NOW }).emptySince).toBe(
      T0 - 30 * H,
    )
  })

  it('is unknown without a series, or without a point', () => {
    expect(
      consumableHistoryFacts({ recent: null, older: null, recentFromMs: T0, nowMs: NOW }),
    ).toEqual({})
    expect(
      consumableHistoryFacts({ recent: series([]), older: null, recentFromMs: T0, nowMs: NOW }),
    ).toEqual({})
  })
})

describe('refilledAt', () => {
  it('is the sample that shows a clear rise from the running low', () => {
    const recent = series([at(0, 80), at(5, 20), at(9, 2.4), at(10, 100), at(30, 40), at(40, 0.1)])
    expect(
      consumableHistoryFacts({ recent, older: null, recentFromMs: T0, nowMs: NOW }).refilledAt,
    ).toBe(T0 + 10 * H)
  })

  it('takes the LAST of two refills', () => {
    const recent = series([at(0, 5), at(1, 100), at(20, 3), at(21, 100), at(40, 1)])
    expect(
      consumableHistoryFacts({ recent, older: null, recentFromMs: T0, nowMs: NOW }).refilledAt,
    ).toBe(T0 + 21 * H)
  })

  it('is not a refill when the level only falls or wobbles inside the deadband', () => {
    const recent = series([at(0, 60), at(1, 58), at(2, 60), at(3, 41), at(4, 42), at(5, 2)])
    expect(
      consumableHistoryFacts({ recent, older: null, recentFromMs: T0, nowMs: NOW }).refilledAt,
    ).toBe(undefined)
  })

  it('a slow refill that climbs in small steps still counts once it is clear', () => {
    const recent = series([at(0, 3), at(1, 12), at(2, 25), at(3, 40), at(30, 8)])
    expect(
      consumableHistoryFacts({ recent, older: null, recentFromMs: T0, nowMs: NOW }).refilledAt,
    ).toBe(T0 + 2 * H)
  })

  it('reads the hourly rollup only for what happened BEFORE the raw window', () => {
    const older = series([at(-300, 4), at(-299, 100), at(-100, 30), at(10, 2), at(11, 90)])
    // The rise at +11 h is inside the raw window, which showed none: ignored.
    const recent = series([at(0, 30), at(20, 2)])
    expect(consumableHistoryFacts({ recent, older, recentFromMs: T0, nowMs: NOW }).refilledAt).toBe(
      T0 - 299 * H,
    )
  })

  it('the raw window wins over the rollup', () => {
    const older = series([at(-300, 4), at(-299, 100)])
    const recent = series([at(0, 3), at(2, 100)])
    expect(consumableHistoryFacts({ recent, older, recentFromMs: T0, nowMs: NOW }).refilledAt).toBe(
      T0 + 2 * H,
    )
  })
})

describe('a raw read that is shorter than the window it was asked for', () => {
  // The window starts at T0 (7 days back) but raw keeps about 4 days: the first
  // raw point is 3 days into the window, `before` is null (purged), and the
  // rollup holds the rest.
  const rawStart = 3 * 24
  const recent = series([at(rawStart, 30), at(rawStart + 20, 2)])
  const facts = (older: NcLevelSeries | null, from: NcLevelSeries | null = recent) =>
    consumableHistoryFacts({ recent: from, older, recentFromMs: T0, nowMs: NOW })

  it('reports a refill from the days between the window start and the first raw point', () => {
    const older = series([at(-40 * 24, 40), at(1 * 24, 2), at(2 * 24, 90), at(rawStart - 1, 30)])
    expect(facts(older).refilledAt).toBe(T0 + 2 * 24 * H)
  })

  it('still ignores a bucket that overlaps the raw samples', () => {
    const older = series([at(-6 * 24, 40), at(rawStart, 100), at(rawStart + 2, 100)])
    expect(facts(older).refilledAt).toBeUndefined()
  })

  it('does not report an older refill as the last when a newer one sits in the gap', () => {
    const older = series([at(-60 * 24, 3), at(-59 * 24, 100), at(1 * 24, 5), at(2 * 24, 95)])
    expect(facts(older).refilledAt).toBe(T0 + 2 * 24 * H)
  })

  it('reads the rollup up to now when raw returned nothing and held nothing before the window', () => {
    const older = series([at(3 * 24, 2), at(4 * 24, 90)])
    expect(facts(older, series([])).refilledAt).toBe(T0 + 4 * 24 * H)
  })
})
