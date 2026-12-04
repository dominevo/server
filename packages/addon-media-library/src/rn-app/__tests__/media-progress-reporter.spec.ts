/** The reporter writes the player's position at the right moments and no others. */
import { describe, expect, it } from 'vitest'
import { PROGRESS_WRITE_INTERVAL_MS } from '../media-progress.js'
import { createProgressReporter, type ProgressSample } from '../media-progress-reporter.js'

function setup() {
  const writes: ProgressSample[] = []
  let clock = 1_000
  const reporter = createProgressReporter({
    itemId: 'e1',
    now: () => clock,
    write: (s) => writes.push(s),
  })
  return {
    reporter,
    writes,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

describe('createProgressReporter', () => {
  it('writes nothing until the file reported its length', () => {
    const { reporter, writes } = setup()
    reporter.tick(60_000, 0)
    reporter.flush(60_000, 0)
    expect(writes).toEqual([])
  })

  it('throttles ticks to one write per interval', () => {
    const { reporter, writes, advance } = setup()
    reporter.tick(10_000, 2_400_000)
    advance(1_000)
    reporter.tick(11_000, 2_400_000)
    advance(PROGRESS_WRITE_INTERVAL_MS)
    reporter.tick(27_000, 2_400_000)
    expect(writes.map((w) => w.positionMs)).toEqual([10_000, 27_000])
  })

  it('a flush writes the final position at once, and only if it moved', () => {
    const { reporter, writes, advance } = setup()
    reporter.tick(10_000, 2_400_000)
    advance(500)
    reporter.flush(14_000, 2_400_000)
    reporter.flush(14_000, 2_400_000)
    expect(writes.map((w) => w.positionMs)).toEqual([10_000, 14_000])
  })

  it('carries the item and the rounded duration', () => {
    const { reporter, writes } = setup()
    reporter.flush(60_000.4, 2_400_000.6)
    expect(writes[0]).toEqual({ itemId: 'e1', positionMs: 60_000, durationMs: 2_400_001 })
  })
})
