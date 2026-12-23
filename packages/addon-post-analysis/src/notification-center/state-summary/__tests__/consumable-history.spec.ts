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
const series = (samples: readonly NcLevelSample[], before: NcLevelSample | null = null) =>
  ({ samples, before }) satisfies NcLevelSeries

describe('emptySince', () => {
  it('is the first point of the trailing run that rounds to 0 percent (60 → 2.4 → 0.1)', () => {
    const recent = series([at(0, 60), at(10, 2.4), at(12, 0.1)])
    expect(consumableHistoryFacts({ recent, older: null, recentFromMs: T0 }).emptySince).toBe(
      T0 + 12 * H,
    )
  })

  it('stays at the start of the run when it keeps reporting empty', () => {
    const recent = series([at(0, 60), at(12, 0.1), at(14, 0), at(20, 0.2)])
    expect(consumableHistoryFacts({ recent, older: null, recentFromMs: T0 }).emptySince).toBe(
      T0 + 12 * H,
    )
  })

  it('is unknown when the newest point is not empty (the history disagrees with the item)', () => {
    const recent = series([at(0, 60), at(12, 0.1), at(14, 2.4)])
    expect(consumableHistoryFacts({ recent, older: null, recentFromMs: T0 }).emptySince).toBe(
      undefined,
    )
  })

  it('is unknown when the run reaches back to the value held before the window', () => {
    const recent = series([at(5, 0.1)], at(-30, 0))
    expect(consumableHistoryFacts({ recent, older: null, recentFromMs: T0 }).emptySince).toBe(
      undefined,
    )
  })

  it('is the first point when the series began empty and nothing is held before it', () => {
    const recent = series([at(5, 0.1), at(6, 0)])
    expect(consumableHistoryFacts({ recent, older: null, recentFromMs: T0 }).emptySince).toBe(
      T0 + 5 * H,
    )
  })

  it('is unknown without a series, or without a point', () => {
    expect(consumableHistoryFacts({ recent: null, older: null, recentFromMs: T0 })).toEqual({})
    expect(consumableHistoryFacts({ recent: series([]), older: null, recentFromMs: T0 })).toEqual(
      {},
    )
  })
})

describe('refilledAt', () => {
  it('is the sample that shows a clear rise from the running low', () => {
    const recent = series([at(0, 80), at(5, 20), at(9, 2.4), at(10, 100), at(30, 40), at(40, 0.1)])
    expect(consumableHistoryFacts({ recent, older: null, recentFromMs: T0 }).refilledAt).toBe(
      T0 + 10 * H,
    )
  })

  it('takes the LAST of two refills', () => {
    const recent = series([at(0, 5), at(1, 100), at(20, 3), at(21, 100), at(40, 1)])
    expect(consumableHistoryFacts({ recent, older: null, recentFromMs: T0 }).refilledAt).toBe(
      T0 + 21 * H,
    )
  })

  it('is not a refill when the level only falls or wobbles inside the deadband', () => {
    const recent = series([at(0, 60), at(1, 58), at(2, 60), at(3, 41), at(4, 42), at(5, 2)])
    expect(consumableHistoryFacts({ recent, older: null, recentFromMs: T0 }).refilledAt).toBe(
      undefined,
    )
  })

  it('a slow refill that climbs in small steps still counts once it is clear', () => {
    const recent = series([at(0, 3), at(1, 12), at(2, 25), at(3, 40), at(30, 8)])
    expect(consumableHistoryFacts({ recent, older: null, recentFromMs: T0 }).refilledAt).toBe(
      T0 + 2 * H,
    )
  })

  it('reads the hourly rollup only for what happened BEFORE the raw window', () => {
    const older = series([at(-300, 4), at(-299, 100), at(-100, 30), at(10, 2), at(11, 90)])
    // The rise at +11 h is inside the raw window, which showed none: ignored.
    const recent = series([at(0, 30), at(20, 2)])
    expect(consumableHistoryFacts({ recent, older, recentFromMs: T0 }).refilledAt).toBe(
      T0 - 299 * H,
    )
  })

  it('the raw window wins over the rollup', () => {
    const older = series([at(-300, 4), at(-299, 100)])
    const recent = series([at(0, 3), at(2, 100)])
    expect(consumableHistoryFacts({ recent, older, recentFromMs: T0 }).refilledAt).toBe(T0 + 2 * H)
  })
})
