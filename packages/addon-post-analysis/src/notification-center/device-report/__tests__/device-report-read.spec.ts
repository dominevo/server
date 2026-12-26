import { describe, expect, it } from 'vitest'
import { deviceReportWindow, readEnergyReport } from '../device-report-read.js'
import {
  counterResult,
  fakeHistory,
  gaugeResult,
  powerResult,
  type SeriesScript,
  type StoredCounter,
} from './history-fake.js'

const END = Date.UTC(2026, 11, 10, 8, 3, 41)
const window24 = deviceReportWindow(END, 24)

describe('deviceReportWindow', () => {
  it('floors the end to five minutes and goes N hours back', () => {
    expect(window24.toMs).toBe(Date.UTC(2026, 11, 10, 8, 0, 0))
    expect(window24.fromMs).toBe(window24.toMs - 24 * 3_600_000)
  })
  it('reads 5m up to 48 h and 1h beyond, never auto', () => {
    expect(deviceReportWindow(END, 48).resolution).toBe('5m')
    expect(deviceReportWindow(END, 49).resolution).toBe('1h')
    expect(deviceReportWindow(END, 744).resolution).toBe('1h')
  })
})

describe('readEnergyReport', () => {
  const full = {
    'solar.energyKwh': counterResult([1, 2, null, 3]),
    'grid.exportKwh': counterResult([1, 1]),
    'grid.importKwh': counterResult([0.5, 0.5]),
  }

  it('sums the deltas of each counter', async () => {
    const r = await readEnergyReport(fakeHistory(full), 7, window24)
    expect(r.producedKwh).toEqual({ kind: 'value', value: 6 })
    expect(r.exportedKwh).toEqual({ kind: 'value', value: 2 })
    expect(r.importedKwh).toEqual({ kind: 'value', value: 1 })
  })

  it('house consumption is the balance, not a counter: produced + imported - exported', async () => {
    const r = await readEnergyReport(fakeHistory(full), 7, window24)
    expect(r.houseKwh).toEqual({ kind: 'value', value: 5 })
    expect(r.selfConsumptionPct).toEqual({ kind: 'value', value: (4 / 6) * 100 })
  })

  it('a battery enters the balance and the gauges are the held end value', async () => {
    const r = await readEnergyReport(
      fakeHistory({
        ...full,
        'storage.chargedKwh': counterResult([2]),
        'storage.dischargedKwh': counterResult([1]),
        'storage.stateOfChargePct': gaugeResult(72),
        'storage.storedKwh': gaugeResult(null, 7.2),
        'storage.capacityKwh': gaugeResult(10),
      }),
      7,
      window24,
    )
    expect(r.houseKwh).toEqual({ kind: 'value', value: 4 })
    expect(r.socPct).toEqual({ kind: 'value', value: 72 })
    expect(r.storedKwh).toEqual({ kind: 'value', value: 7.2 })
    expect(r.capacityKwh).toEqual({ kind: 'value', value: 10 })
  })

  it('a counter reset inside the window does not subtract: the deltas decide', async () => {
    const r = await readEnergyReport(
      fakeHistory({ 'solar.energyKwh': counterResult([4, 0, 3]) }),
      7,
      window24,
    )
    expect(r.producedKwh).toEqual({ kind: 'value', value: 7 })
  })

  it('a flat counter read recently is 0; a dead one is n/d, not 0', async () => {
    const flat = await readEnergyReport(
      fakeHistory({
        'solar.energyKwh': counterResult([], { before: 5, beforeT: window24.fromMs - 1000 }),
      }),
      7,
      window24,
    )
    expect(flat.producedKwh).toEqual({ kind: 'value', value: 0 })
    const dead = await readEnergyReport(
      fakeHistory({
        'solar.energyKwh': counterResult([], {
          before: 5,
          beforeT: window24.fromMs - 5 * 86_400_000,
        }),
      }),
      7,
      window24,
    )
    expect(dead.producedKwh).toEqual({ kind: 'unknown' })
  })

  it('a failed read is unknown and counted; the other lines still answer', async () => {
    const r = await readEnergyReport(
      fakeHistory({ ...full, 'grid.exportKwh': 'throw' }),
      7,
      window24,
    )
    expect(r.exportedKwh).toEqual({ kind: 'unknown' })
    expect(r.houseKwh).toEqual({ kind: 'unknown' })
    expect(r.producedKwh.kind).toBe('value')
    expect(r.failedReads).toBe(1)
  })

  it('a series the device does not record is absent, not unknown, and is never queried', async () => {
    const history = fakeHistory({ 'solar.energyKwh': counterResult([1]) })
    const r = await readEnergyReport(history, 7, window24)
    expect(r.heatPumpKwh).toEqual({ kind: 'absent' })
    expect(r.socPct).toEqual({ kind: 'absent' })
    expect(history.queries.map((q) => q.key)).toEqual(['cap:energy-system.solar.energyKwh'])
  })

  it('a truncated answer, or another resolution than asked, is unknown', async () => {
    const r = await readEnergyReport(
      fakeHistory({
        'solar.energyKwh': counterResult([1], { truncated: true }),
        'grid.importKwh': counterResult([1], { resolution: '1h' }),
      }),
      7,
      window24,
    )
    expect(r.producedKwh).toEqual({ kind: 'unknown' })
    expect(r.importedKwh).toEqual({ kind: 'unknown' })
  })

  it('asks the explicit tier and the closed window', async () => {
    const history = fakeHistory({ 'solar.energyKwh': counterResult([1]) })
    await readEnergyReport(history, 7, deviceReportWindow(END, 72))
    expect(history.queries[0]).toMatchObject({
      deviceId: 7,
      resolution: '1h',
      to: Date.UTC(2026, 11, 10, 8, 0, 0) - 1,
    })
  })

  it('a failed listing throws: nothing is known about the device', async () => {
    const history = fakeHistory(full)
    history.listFails = true
    await expect(readEnergyReport(history, 7, window24)).rejects.toThrow('list down')
  })
})

/** One delta of 1 per bucket from one bucket before `from` to one after `to`. */
function everyBucket(fromMs: number, toMs: number, widthMs: number): StoredCounter {
  const buckets: { t: number; delta: number }[] = []
  for (let t = fromMs - widthMs; t <= toMs + widthMs; t += widthMs) buckets.push({ t, delta: 1 })
  return { kind: 'stored', buckets }
}

describe('the read window covers whole buckets only (planning#1138)', () => {
  const HOUR = 3_600_000
  // 08:23:41 is not on the hour: a 5-minute floor alone would leave it mid-bucket on the 1h tier.
  const UNALIGNED_END = Date.UTC(2026, 11, 10, 8, 23, 41)

  it('72 h on the 1h tier: from up, to down to the hour, exactly 72 buckets', async () => {
    const w = deviceReportWindow(UNALIGNED_END, 72)
    expect(w.toMs).toBe(Date.UTC(2026, 11, 10, 8, 0, 0))
    expect(w.fromMs).toBe(w.toMs - 72 * HOUR)
    const history = fakeHistory({ 'solar.energyKwh': everyBucket(w.fromMs, w.toMs, HOUR) })
    const r = await readEnergyReport(history, 7, w)
    expect(r.producedKwh).toEqual({ kind: 'value', value: 72 })
    // The store reads `to` inclusive: the bucket starting at the window end is not asked for.
    expect(history.queries[0]?.to).toBe(w.toMs - 1)
    expect(history.queries[0]?.from).toBe(w.fromMs)
  })

  it('24 h on the 5m tier: the bucket starting at the window end is not counted', async () => {
    const w = deviceReportWindow(UNALIGNED_END, 24)
    expect(w.toMs).toBe(Date.UTC(2026, 11, 10, 8, 20, 0))
    const history = fakeHistory({ 'solar.energyKwh': everyBucket(w.fromMs, w.toMs, 300_000) })
    const r = await readEnergyReport(history, 7, w)
    expect(r.producedKwh).toEqual({ kind: 'value', value: 288 })
    expect(history.queries[0]?.to).toBe(w.toMs - 1)
  })

  it('a window end already on the grid is unchanged on the 5m tier', () => {
    const on = Date.UTC(2026, 11, 10, 8, 0, 0)
    expect(deviceReportWindow(on, 24).toMs).toBe(on)
    expect(deviceReportWindow(on, 24).fromMs).toBe(on - 24 * HOUR)
  })
})

describe('readEnergyReport peaks', () => {
  const counters = {
    'solar.energyKwh': counterResult([20]),
    'grid.exportKwh': counterResult([6]),
    'grid.importKwh': counterResult([4]),
  }

  it('takes the highest max and the lowest min over the points, with the bucket start', async () => {
    const r = await readEnergyReport(
      fakeHistory({
        ...counters,
        'solar.powerW': powerResult([
          [1000, 0, 800],
          [2000, 10, 4200],
          [3000, 0, 3100],
        ]),
        'grid.powerW': powerResult([
          [1000, -1500, 200],
          [2000, -3900, -100],
          [3000, 50, 2600],
        ]),
      }),
      7,
      window24,
    )
    expect(r.peaks.solar.max).toEqual({ kind: 'value', valueW: 4200, atMs: 2000 })
    expect(r.peaks.solar.min).toEqual({ kind: 'value', valueW: 0, atMs: 1000 })
    expect(r.peaks.grid.max).toEqual({ kind: 'value', valueW: 2600, atMs: 3000 })
    expect(r.peaks.grid.min).toEqual({ kind: 'value', valueW: -3900, atMs: 2000 })
  })

  it('a series the device lacks is absent; a series with no points is unknown no-history, never 0', async () => {
    const r = await readEnergyReport(
      fakeHistory({ ...counters, 'house.powerW': powerResult([]) }),
      7,
      window24,
    )
    expect(r.peaks.solar.max).toEqual({ kind: 'absent' })
    expect(r.peaks.house.max).toEqual({ kind: 'unknown', reason: 'no-history' })
    expect(r.peaks.house.min).toEqual({ kind: 'unknown', reason: 'no-history' })
  })

  it('a failed or truncated read is unknown with its reason, and a failure counts as failedReads', async () => {
    const r = await readEnergyReport(
      fakeHistory({
        ...counters,
        'solar.powerW': 'throw',
        'house.powerW': powerResult([[1000, 0, 9]], { truncated: true }),
      }),
      7,
      window24,
    )
    expect(r.peaks.solar.max).toEqual({ kind: 'unknown', reason: 'read-failed' })
    expect(r.peaks.house.max).toEqual({ kind: 'unknown', reason: 'truncated' })
    expect(r.failedReads).toBe(1)
  })
})

describe('a system that has only a part (planning#1629)', () => {
  it('the house is left out when what it is worked out from is not metered', async () => {
    const solar = fakeHistory({ 'solar.energyKwh': counterResult([3]) })
    expect((await readEnergyReport(solar, 7, window24)).houseKwh).toEqual({ kind: 'absent' })
  })

  it('the house meters itself when it cannot be worked out', async () => {
    const load = fakeHistory({
      'house.energyKwh': counterResult([9]),
      'grid.importKwh': counterResult([9]),
    })
    const r = await readEnergyReport(load, 7, window24)
    expect(r.houseKwh).toEqual({ kind: 'value', value: 9 })
    expect(r.producedKwh).toEqual({ kind: 'absent' })
  })

  it('the own meter of the house leaves the heat pump out: it is added', async () => {
    const load = {
      'house.energyKwh': counterResult([8]),
      'heatPump.energyKwh': counterResult([12]),
      'grid.importKwh': counterResult([20]),
    }
    const r = await readEnergyReport(fakeHistory(load), 7, window24)
    expect(r.houseKwh).toEqual({ kind: 'value', value: 20 })
    expect(r.shares.heatPumpOfHousePct.value).toBeCloseTo(60)
    const unread: readonly SeriesScript[] = [
      { 'heatPump.energyKwh': 'throw' },
      { 'heatPump.powerW': powerResult([]) },
    ]
    for (const pump of unread) {
      const { 'heatPump.energyKwh': _pump, ...rest } = load
      const own = await readEnergyReport(fakeHistory({ ...rest, ...pump }), 7, window24)
      expect(own.houseKwh).toEqual({ kind: 'unknown' })
    }
  })

  it('has no self-sufficiency without a source of its own', async () => {
    const load = await readEnergyReport(
      fakeHistory({ 'house.energyKwh': counterResult([9]), 'grid.importKwh': counterResult([9]) }),
      7,
      window24,
    )
    expect(load.shares.selfSufficiencyPct).toEqual({ value: null, reason: 'absent' })
  })
})

describe('readEnergyReport shares', () => {
  it('fills the shares from the totals the report already carries', async () => {
    const r = await readEnergyReport(
      fakeHistory({
        'solar.energyKwh': counterResult([20]),
        'grid.exportKwh': counterResult([6]),
        'grid.importKwh': counterResult([4]),
        'storage.chargedKwh': counterResult([5]),
        'storage.dischargedKwh': counterResult([3]),
        'heatPump.energyKwh': counterResult([4]),
      }),
      7,
      window24,
    )
    expect(r.shares.houseFromSolarPct.value).toBe(56.25)
    expect(r.shares.selfSufficiencyPct.value).toBe(75)
    expect(r.shares.heatPumpOfHousePct.value).toBe(25)
    expect(r.shares.exportOfProductionPct.value).toBe(30)
  })

  it('an unreadable import nulls the shares that need it, with a reason', async () => {
    const r = await readEnergyReport(
      fakeHistory({
        'solar.energyKwh': counterResult([20]),
        'grid.exportKwh': counterResult([6]),
        'grid.importKwh': 'throw',
      }),
      7,
      window24,
    )
    expect(r.shares.selfSufficiencyPct).toEqual({ value: null, reason: 'missing-input' })
    expect(r.shares.exportOfProductionPct.value).toBe(30)
  })

  it('a battery that recorded no counters is missing-input; no battery at all counts as zero flow', async () => {
    const noBattery = await readEnergyReport(
      fakeHistory({
        'solar.energyKwh': counterResult([20]),
        'grid.exportKwh': counterResult([6]),
        'grid.importKwh': counterResult([4]),
      }),
      7,
      window24,
    )
    // house = 18; solar direct = 14
    expect(noBattery.shares.houseFromSolarPct.value).toBeCloseTo((14 / 18) * 100)
    const socOnly = await readEnergyReport(
      fakeHistory({
        'solar.energyKwh': counterResult([20]),
        'grid.exportKwh': counterResult([6]),
        'grid.importKwh': counterResult([4]),
        'storage.stateOfChargePct': gaugeResult(50),
      }),
      7,
      window24,
    )
    expect(socOnly.shares.houseFromSolarPct).toEqual({ value: null, reason: 'missing-input' })
  })
})
