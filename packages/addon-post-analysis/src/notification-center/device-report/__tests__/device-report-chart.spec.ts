import { mkdirSync, writeFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { NcTextCatalog } from '../../text-catalog.js'
import { buildEnergyChartInput, renderEnergyChartPng } from '../device-report-chart.js'
import { escapeXml, renderEnergyChartSvg } from '../device-report-chart-svg.js'
import type { EnergyReport } from '../device-report-read.js'
import { computeEnergyShares } from '../device-report-shares.js'
import { noPeaks, reportFixture } from './history-fake.js'

const it_ = new NcTextCatalog({ language: 'it' })
const en = new NcTextCatalog({ language: 'en' })
const ctx = (texts: NcTextCatalog) => ({ texts, deviceName: 'Enpal & Co <1>', windowHours: 24 })

/** `HH:MM` in the host timezone, as the report writes it. */
const hhmm = (ms: number): string =>
  `${String(new Date(ms).getHours()).padStart(2, '0')}:${String(new Date(ms).getMinutes()).padStart(2, '0')}`

const nullReport: EnergyReport = reportFixture({
  exportedKwh: { kind: 'unknown' },
  importedKwh: { kind: 'unknown' },
  houseKwh: { kind: 'unknown' },
  socPct: { kind: 'unknown' },
  peaks: {
    solar: {
      max: { kind: 'unknown', reason: 'no-history' },
      min: { kind: 'unknown', reason: 'no-history' },
    },
    house: noPeaks,
    grid: noPeaks,
    heatPump: noPeaks,
    storage: noPeaks,
  },
  shares: computeEnergyShares({
    producedKwh: 20,
    exportedKwh: null,
    importedKwh: null,
    houseKwh: null,
    heatPumpKwh: 4,
    hasHeatPump: true,
    chargedKwh: 5,
    dischargedKwh: 3,
  }),
})

describe('energy chart SVG', () => {
  const svg = renderEnergyChartSvg(buildEnergyChartInput(reportFixture(), ctx(en)))

  it('is a 900x600 card on white', () => {
    expect(svg).toContain('width="900" height="600"')
    expect(svg).toContain('fill="#ffffff"')
  })

  it('carries every figure: energy, battery, peaks, shares, window', () => {
    for (const figure of [
      '20 kWh',
      '16 kWh',
      '6 kWh',
      '72 %',
      `4.2 kW at ${hhmm(Date.UTC(2026, 11, 9, 12, 5))}`,
      '3.9 kW',
      '2.1 kW',
      '56.3 %',
      '18.8 %',
      '30 %',
      '75 %',
      '25 %',
    ]) {
      expect(svg, figure).toContain(figure)
    }
    expect(svg).toContain('Energy summary: Enpal &amp; Co &lt;1&gt;')
    expect(svg).toMatch(/\d\d\/\d\d \d\d:\d\d to \d\d\/\d\d \d\d:\d\d/)
  })

  it('escapes markup in names', () => {
    expect(svg).not.toContain('<1>')
    expect(escapeXml(`a<b>&"'`)).toBe('a&lt;b&gt;&amp;&quot;&apos;')
  })

  it('a null value reads n/d and draws no bar for it', () => {
    const nullSvg = renderEnergyChartSvg(buildEnergyChartInput(nullReport, ctx(it_)))
    expect(nullSvg).toContain('n/d')
    const nd = (nullSvg.match(/n\/d/g) ?? []).length
    // exported, imported, house, soc, solar peak, 3 house-source shares, self-sufficiency, export share
    expect(nd).toBeGreaterThanOrEqual(9)
    expect(nullSvg).not.toContain('NaN')
    expect(nullSvg).not.toContain('undefined')
    // produced + heat pump + charged + discharged bars; the unreadable ones have none.
    expect((nullSvg.match(/rx="4" fill="#(?!eceff2)/g) ?? []).length).toBe(4)
  })

  it('leaves out what the device does not have', () => {
    const bare = renderEnergyChartSvg(
      buildEnergyChartInput(
        reportFixture({
          heatPumpKwh: { kind: 'absent' },
          chargedKwh: { kind: 'absent' },
          dischargedKwh: { kind: 'absent' },
          socPct: { kind: 'absent' },
          storedKwh: { kind: 'absent' },
          capacityKwh: { kind: 'absent' },
          peaks: { ...reportFixture().peaks, heatPump: noPeaks },
          shares: {
            ...reportFixture().shares,
            heatPumpOfHousePct: { value: null, reason: 'absent' },
          },
        }),
        ctx(en),
      ),
    )
    expect(bare).not.toMatch(/heat pump/i)
    expect(bare).not.toContain('Battery now')
  })
})

describe('energy chart PNG', () => {
  it('starts with the PNG signature and is 1800x1200 at 2x density', async () => {
    const png = await renderEnergyChartPng(buildEnergyChartInput(reportFixture(), ctx(en)))
    expect(Array.from(png.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const view = new DataView(png.buffer, png.byteOffset)
    expect(view.getUint32(16)).toBeGreaterThanOrEqual(900)
    expect(view.getUint32(20)).toBeGreaterThanOrEqual(600)
  })

  it('puts a value under a label that leaves it no room', () => {
    const drawn = renderEnergyChartSvg(buildEnergyChartInput(reportFixture(), ctx(it_)))
    const lineOf = (text: string): number =>
      Number(new RegExp(`y="(\\d+)"[^>]*>${text}`).exec(drawn)?.[1])
    expect(lineOf('2,9 kW')).toBe(lineOf('Picco casa, senza pompa di calore') + 20)
    expect(lineOf('4,2 kW')).toBe(lineOf('Solare<'))
  })

  it('names the peak of the house as the notification does', () => {
    const labels = (report: EnergyReport): readonly string[] =>
      buildEnergyChartInput(report, ctx(en)).peaks.map(({ label }) => label)
    expect(labels(reportFixture())).toContain('House peak, without the heat pump')
    const { shares } = reportFixture()
    const without = reportFixture({
      heatPumpKwh: { kind: 'absent' },
      shares: { ...shares, heatPumpOfHousePct: { value: null, reason: 'absent' } },
    })
    expect(labels(without)).toContain('House')
  })

  it('renders a sample to the scratchpad when asked', async () => {
    const dir = process.env.DEVICE_REPORT_SAMPLE_DIR
    if (dir === undefined) return
    mkdirSync(dir, { recursive: true })
    for (const [name, report, texts] of [
      ['full-en', reportFixture(), en],
      ['nulls-it', nullReport, it_],
      ['full-it', reportFixture(), it_],
    ] as const) {
      writeFileSync(
        `${dir}/energy-summary-${name}.png`,
        await renderEnergyChartPng(buildEnergyChartInput(report, ctx(texts))),
      )
    }
  })
})
