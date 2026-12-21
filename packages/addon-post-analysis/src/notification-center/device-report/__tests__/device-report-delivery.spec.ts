import { describe, expect, it } from 'vitest'
import { NcTextCatalog } from '../../text-catalog.js'
import { buildDeviceReportOutboxInputs } from '../device-report-delivery.js'
import { reportFixture } from './history-fake.js'

const hhmm = (ms: number): string =>
  `${String(new Date(ms).getHours()).padStart(2, '0')}:${String(new Date(ms).getMinutes()).padStart(2, '0')}`

const base = {
  texts: new NcTextCatalog({ language: 'en' }),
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
        },
      ])
    }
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
