import { describe, expect, it } from 'vitest'
import { deviceReportWindow, readEnergyReport } from '../device-report-read.js'
import { counterResult, fakeHistory, gaugeResult } from './history-fake.js'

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
      to: Date.UTC(2026, 11, 10, 8, 0, 0),
    })
  })

  it('a failed listing throws: nothing is known about the device', async () => {
    const history = fakeHistory(full)
    history.listFails = true
    await expect(readEnergyReport(history, 7, window24)).rejects.toThrow('list down')
  })
})
