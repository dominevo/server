import { describe, expect, it } from 'vitest'

import { CELL_GAP, CELL_PAD, MAX_DAY_CHIPS, cellMetrics, chipLayout } from '../calendar-month-chips.js'

const metrics = cellMetrics(11, 12, 1)
/** A row tall enough for `chips` chips plus the "+N" line. */
const rowFor = (chips: number, withMore: boolean): number => 2 * CELL_PAD + metrics.head + CELL_GAP + chips * (metrics.chip + CELL_GAP) + (withMore ? metrics.more : 0)

describe('how many chips a day cell shows', () => {
  it('lists up to four events as chips when the row is tall enough', () => {
    for (const count of [1, 2, 3, MAX_DAY_CHIPS]) expect(chipLayout(count, rowFor(MAX_DAY_CHIPS, false) + 4, metrics)).toEqual({ shown: count, more: 0 })
  })
  it('with more than four events lists three and "+N"', () => {
    expect(chipLayout(5, 400, metrics)).toEqual({ shown: 3, more: 2 })
    expect(chipLayout(9, 400, metrics)).toEqual({ shown: 3, more: 6 })
  })
  it('an empty day shows nothing', () => {
    expect(chipLayout(0, 400, metrics)).toEqual({ shown: 0, more: 0 })
  })
  it('a short row shows fewer chips and "+N", never a cut chip', () => {
    const row = rowFor(2, true)
    const layout = chipLayout(4, row, metrics)
    expect(layout.shown).toBeLessThan(4)
    expect(layout.shown + layout.more).toBe(4)
    expect(layout.more).toBeGreaterThan(0)
    // what is drawn fits: the chips and the "+N" line within the room under the day number
    const used = layout.shown * (metrics.chip + CELL_GAP) + metrics.more
    expect(used).toBeLessThanOrEqual(row - 2 * CELL_PAD - metrics.head)
  })
  it('a row with no room for a chip shows only "+N" with every event in it', () => {
    expect(chipLayout(3, 2 * CELL_PAD + metrics.head + metrics.more, metrics)).toEqual({ shown: 0, more: 3 })
  })
  it('large text takes more room: the same row shows fewer chips', () => {
    const big = cellMetrics(11, 12, 2)
    const normal = chipLayout(4, 110, metrics).shown
    expect(chipLayout(4, 110, big).shown).toBeLessThan(normal)
  })
})
