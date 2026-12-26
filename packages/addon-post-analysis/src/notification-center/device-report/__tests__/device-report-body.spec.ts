import { describe, expect, it } from 'vitest'
import { NcTextCatalog } from '../../text-catalog.js'
import { energyText } from '../device-report-body.js'
import { deviceReportWindow, type EnergyReport, type ReportLine } from '../device-report-read.js'
import { noPeaks, reportFixture } from './history-fake.js'

const ABSENT: ReportLine = { kind: 'absent' }
const v = (value: number): ReportLine => ({ kind: 'value', value })
const NA: ReportLine = { kind: 'unknown' }

function report(over: Partial<EnergyReport> = {}): EnergyReport {
  return {
    window: deviceReportWindow(Date.UTC(2026, 11, 10, 8), 24),
    producedKwh: v(12.34),
    exportedKwh: v(3),
    importedKwh: v(1.5),
    houseKwh: v(10.84),
    heatPumpKwh: ABSENT,
    chargedKwh: ABSENT,
    dischargedKwh: ABSENT,
    selfConsumptionPct: v(75),
    socPct: ABSENT,
    storedKwh: ABSENT,
    capacityKwh: ABSENT,
    peaks: { ...reportFixture().peaks, heatPump: noPeaks },
    shares: { ...reportFixture().shares, heatPumpOfHousePct: { value: null, reason: 'absent' } },
    failedReads: 0,
    uncovered: null,
    curve: [],
    ...over,
  }
}

const textOf = (texts: NcTextCatalog, own: EnergyReport): string =>
  energyText(texts, { report: own, previous: null, windowHours: 24, timezone: 'UTC' })

describe('the whole text of an energy summary', () => {
  it('writes English with a dot decimal, omitting what the device lacks', () => {
    const body = textOf(new NcTextCatalog({ language: 'en' }), report())
    expect(body).toContain('12.3 kWh')
    expect(body).toContain('24')
    expect(body).not.toMatch(/battery|heat/i)
  })

  it('writes Italian with a comma decimal', () => {
    const body = textOf(new NcTextCatalog({ language: 'it' }), report())
    expect(body).toContain('12,3 kWh')
    expect(body).toContain('Ultime 24 h')
    expect(body).toContain('Prodotti')
  })

  it('an unreadable value is n/d, never 0', () => {
    const body = textOf(
      new NcTextCatalog({ language: 'it' }),
      report({ exportedKwh: NA, houseKwh: NA }),
    )
    expect(body).toContain('n/d')
    expect(body).not.toMatch(/\b0 kWh/)
  })

  it('a battery adds the charge line and the state line with stored and capacity', () => {
    const body = textOf(
      new NcTextCatalog({ language: 'en' }),
      report({
        chargedKwh: v(2),
        dischargedKwh: NA,
        socPct: v(72),
        storedKwh: v(7.2),
        capacityKwh: v(10),
      }),
    )
    expect(body).toContain('2 kWh')
    expect(body).toContain('n/a')
    expect(body).toContain('72 %')
    expect(body).toContain('7.2')
    expect(body).toContain('10 kWh')
  })
})
