import type { EnergySystemStatus } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import type { PartReads } from '../device-report-coverage.js'
import { provePart } from '../device-report-proof.js'

const HOUR = 3_600_000
const window = { fromMs: 100 * HOUR, toMs: 124 * HOUR, bucketMs: 300_000 }
const LAST = 40 * HOUR
const pump = (value: number, counter: number | null): Pick<PartReads, 'power' | 'counters'> => ({
  power: { kind: 'read', points: [], held: { value, t: LAST } },
  counters:
    counter === null
      ? []
      : [
          {
            key: 'heatPump.energyKwh',
            kind: 'read',
            beforeMs: LAST,
            moves: [],
            stepKwh: 0.01,
            last: { value: counter, t: LAST },
          },
        ],
})
const live = (powerW: number | null, energyKwh: number | null): EnergySystemStatus => ({
  solar: null,
  grid: null,
  house: null,
  heatPump: { powerW, energyKwh, todayKwh: null },
  storage: null,
  lastFetchedAt: window.toMs,
})
const sinceOf = async (
  reads: Pick<PartReads, 'power' | 'counters'>,
  now: EnergySystemStatus | null,
  hasRow = false,
) => (await provePart('heatPump', reads, now, window, async () => hasRow)).sinceMs

describe('what the part says now proves its last row', () => {
  it('when power and counter are what they were', async () => {
    expect(await sinceOf(pump(0, 20), live(0, 20))).toBe(LAST)
    expect(await sinceOf(pump(0, 20), live(49, 20))).toBe(LAST)
    expect(await sinceOf(pump(300, null), live(310, null))).toBe(LAST)
  })

  it('and not otherwise', async () => {
    expect(await sinceOf(pump(0, 20), null)).toBeNull()
    expect(await sinceOf(pump(0, 20), live(null, 20))).toBeNull()
    expect(await sinceOf(pump(0, 20), live(50, 20))).toBeNull()
    expect(await sinceOf(pump(0, 20), live(0, 20.01))).toBeNull()
    expect(await sinceOf(pump(0, 20), live(0, null))).toBeNull()
    // It moved between the window and now.
    expect(await sinceOf(pump(0, 20), live(0, 20), true)).toBeNull()
    // It says that it draws 900 W, and its counter stood still.
    expect(await sinceOf(pump(900, 20), live(900, 20))).toBeNull()
  })
})
