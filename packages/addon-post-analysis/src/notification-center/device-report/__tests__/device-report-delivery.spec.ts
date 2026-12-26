import { describe, expect, it } from 'vitest'
import { makeRecordingLogger } from '../../../pipeline-analytics/__tests__/boot-analytics.js'
import { NcTextCatalog } from '../../text-catalog.js'
import { buildDeviceReportOutboxInputs } from '../device-report-delivery.js'
import { reportFixture } from './history-fake.js'

const hhmm = (ms: number): string =>
  `${String(new Date(ms).getHours()).padStart(2, '0')}:${String(new Date(ms).getMinutes()).padStart(2, '0')}`

const base = {
  texts: new NcTextCatalog({ language: 'en' }),
  logger: makeRecordingLogger([]),
  ruleId: 'dr-1',
  ruleName: 'Energy',
  deviceId: 42,
  deviceName: 'Hybrid',
  scheduleWindow: { startMs: 0, endMs: 1_000_000 },
  windowHours: 24,
  report: reportFixture(),
  targets: [{ targetId: 'phone' }, { targetId: 'tablet' }],
  priority: 3,
}

const ART = `art_${'A'.repeat(22)}`

describe('buildDeviceReportOutboxInputs', () => {
  it('carries the chart as an image artifact on every row', () => {
    const rows = buildDeviceReportOutboxInputs({
      ...base,
      chart: { artifactId: ART, mime: 'image/png', name: 'energy-summary.png' },
    })
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      expect(row.payload.artifacts).toEqual([
        {
          mediaType: 'image',
          artifactId: ART,
          mime: 'image/png',
          name: 'energy-summary.png',
          undrawn: true,
        },
      ])
    }
  })

  it('keeps in front what its rule asks for, on every row (planning#1636)', () => {
    const rows = buildDeviceReportOutboxInputs({ ...base, keepInFrontMin: 5 })
    expect(rows.length).toBeGreaterThan(0)
    for (const { payload } of rows) expect(payload.keepInFront).toEqual({ minutes: 5 })
    for (const { payload } of buildDeviceReportOutboxInputs({ ...base, keepInFrontMin: 0 }))
      expect(payload).not.toHaveProperty('keepInFront')
  })

  it('no chart, no artifacts key', () => {
    for (const row of buildDeviceReportOutboxInputs(base)) {
      expect(row.payload.artifacts).toBeUndefined()
    }
  })

  it('exposes peaks and shares as template variables, n/a for a null share', () => {
    const [row] = buildDeviceReportOutboxInputs({
      ...base,
      template: {
        body: '{{peakSolar}} @{{peakSolarAt}} imp {{peakImport}} exp {{peakExport}} chg {{peakCharge}} dis {{peakDischarge}} | {{solarMax}} {{gridMin}} | {{houseFromSolar}} {{selfSufficiency}} {{exportOfProduction}}',
      },
    })
    expect(row?.payload.template?.body).toBe(
      `4.2 kW @${hhmm(Date.UTC(2026, 11, 9, 12, 5))} imp 1.8 kW exp 3.9 kW chg 2.5 kW dis 2.1 kW | 4.2 kW -3.9 kW | 56.3 % 75 % 30 %`,
    )
    const [nulled] = buildDeviceReportOutboxInputs({
      ...base,
      report: reportFixture({
        shares: {
          ...reportFixture().shares,
          selfSufficiencyPct: { value: null, reason: 'missing-input' },
        },
      }),
      template: { body: '{{selfSufficiency}}' },
    })
    expect(nulled?.payload.template?.body).toBe('n/a')
  })
})

describe('what a row says closed, whole and drawn (planning#1629)', () => {
  const rowOf = (over: Partial<Parameters<typeof buildDeviceReportOutboxInputs>[0]> = {}) => {
    const [row] = buildDeviceReportOutboxInputs({ ...base, timezone: 'UTC', ...over })
    if (row === undefined) throw new Error('no row')
    return row.payload
  }

  it('keeps the whole text, closes with the sentence, and says the drawing holds the text', () => {
    const payload = rowOf()
    expect(payload.content).toBeDefined()
    expect(payload.bodyRepeatsContent).toBe(true)
    expect(payload.closed).toEqual({
      total: null,
      body: 'Produced 20 kWh, self-sufficiency 75 %',
    })
    expect(payload.template?.body).toContain('Battery: charged 5 kWh / discharged 3 kWh')
  })

  it('a body of the author stays, and the drawing leaves out what it says', () => {
    const payload = rowOf({ template: { body: 'Sun: {{produced}}' } })
    expect(payload.template?.body).toBe('Sun: 20 kWh')
    expect(payload.closed).toBeUndefined()
    expect(payload.bodyRepeatsContent).toBeUndefined()
    expect(JSON.stringify(payload.content)).not.toContain('Produced')
    expect(JSON.stringify(payload.content)).toContain('Used, kWh')
  })

  it('a body that is the summary alone is ours', () => {
    expect(rowOf({ template: { body: ' {{summary}} ' } }).closed).toEqual(rowOf().closed)
  })

  it('a text the operator worded in the catalog is never put away', () => {
    const texts = new NcTextCatalog({
      language: 'en',
      overrides: { en: { 'device-report.energy.line.house': 'Home sweet home {{value}}' } },
    })
    const payload = rowOf({ texts })
    expect(payload.content).toBeDefined()
    expect(payload.closed).toBeUndefined()
  })
})
