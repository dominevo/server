import { describe, expect, it } from 'vitest'
import type { DeviceHistoryQueryResult } from '../../capabilities/device-history.cap.js'
import { balanceConsumptionKwh, counterDayTotal, energyBalance } from '../energy-balance.js'

const point = (
  t: number,
  delta: number | null,
): DeviceHistoryQueryResult['series'][number]['points'][number] => ({
  t,
  samples: 1,
  mean: null,
  twMean: null,
  min: 0,
  max: 0,
  last: null,
  delta,
  state: null,
  states: null,
})

function counter(
  deltas: readonly (number | null)[],
  before: number | null = null,
  beforeT = -1,
): DeviceHistoryQueryResult {
  return {
    resolution: '5m',
    truncated: false,
    series: [
      {
        scope: '',
        before: before === null ? null : { t: beforeT, value: before, state: null },
        derivedFrom: null,
        points: deltas.map((d, i) => point(i * 300_000, d)),
      },
    ],
  }
}

describe('counterDayTotal', () => {
  it('sums the deltas, skipping unknown ones', () => {
    expect(counterDayTotal(counter([null, 1.5, 2, null, 0.5]), 0)).toBe(4)
  })
  it('is null, not 0, when nothing was recorded or no delta is known', () => {
    expect(counterDayTotal(counter([]), 0)).toBeNull()
    expect(counterDayTotal(counter([null, null]), 0)).toBeNull()
    expect(counterDayTotal(undefined, 0)).toBeNull()
  })
  it('keeps a genuine zero', () => {
    expect(counterDayTotal(counter([0, 0]), 0)).toBe(0)
  })
  it('a flat counter (no growth, held value known before the window) is 0, not unknown', () => {
    expect(counterDayTotal(counter([], 1234.5), 0)).toBe(0)
    expect(counterDayTotal(counter([null, null], 8), 0)).toBe(0)
  })
  it('a flat counter last read weeks before the window is a dead sensor: unknown', () => {
    const DAY = 86_400_000
    const from = 40 * DAY
    expect(counterDayTotal(counter([], 8, from - 30 * DAY), from)).toBeNull()
    expect(counterDayTotal(counter([], 8, from - 2 * DAY), from)).toBeNull()
    expect(counterDayTotal(counter([], 8, from - DAY), from)).toBe(0)
    expect(counterDayTotal(counter([], 8, from - 1000), from)).toBe(0)
  })
  it('a read with no series at all stays unknown', () => {
    expect(counterDayTotal({ resolution: '5m', truncated: false, series: [] }, 0)).toBeNull()
  })
})

describe('energyBalance', () => {
  const base = {
    producedKwh: 10,
    importedKwh: 4,
    exportedKwh: 3,
    chargedKwh: 2,
    dischargedKwh: 1,
    heatPumpKwh: 5,
    hasStorage: true,
  }
  it('consumption = produced + imported - exported + discharged - charged', () => {
    expect(balanceConsumptionKwh(base)).toBe(10)
    expect(energyBalance(base, true).consumptionKwh).toBe(10)
    expect(energyBalance(base, true).householdKwh).toBe(5)
  })
  it('a system with storage but no counters is an unknown balance, not 0', () => {
    expect(balanceConsumptionKwh({ ...base, chargedKwh: null, dischargedKwh: null })).toBeNull()
  })
  it('a system without storage needs no storage counters', () => {
    expect(
      balanceConsumptionKwh({
        ...base,
        chargedKwh: null,
        dischargedKwh: null,
        hasStorage: false,
      }),
    ).toBe(11)
  })
})
