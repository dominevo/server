/**
 * An {@link EnergyReport} → the picture: the chart's input from the very figures
 * the notification text carries, then SVG → PNG with `sharp`.
 *
 * The rasteriser is the one failure point: {@link renderEnergyChartPng} THROWS and
 * the producer decides what a failed picture costs (nothing but the picture).
 */

import sharp from 'sharp'
import { hourText, isoDayText } from '../hour-text.js'
import type { NcTextCatalog } from '../text-catalog.js'
import { lineText } from './device-report-body.js'
import {
  type ChartBarRow,
  type ChartPeakRow,
  type ChartSegment,
  type ChartTone,
  type EnergyChartInput,
  renderEnergyChartSvg,
} from './device-report-chart-svg.js'
import {
  directionalPeaks,
  hasHeatPump,
  type PeakFigure,
  shareText,
} from './device-report-figures.js'
import type { EnergyReport, ReportLine } from './device-report-read.js'
import type { Share } from './device-report-shares.js'

function valueOf(line: ReportLine): number | null {
  return line.kind === 'value' ? line.value : null
}

export interface EnergyChartContext {
  readonly texts: NcTextCatalog
  readonly deviceName: string
  readonly windowHours: number
  /** The zone the hours are told in. Absent = the host's. */
  readonly timezone?: string | undefined
}

interface EnergySpec {
  readonly key: string
  readonly line: ReportLine
  readonly tone: ChartTone
}

interface SourceSpec {
  readonly key: string
  readonly share: Share
  readonly tone: ChartTone
}

/** Rows for the series the device HAS: an absent one is left out, an unreadable one is "n/d". */
export function buildEnergyChartInput(
  report: EnergyReport,
  ctx: EnergyChartContext,
): EnergyChartInput {
  const { texts } = ctx
  const t = (key: string, vars?: Record<string, string>): string =>
    texts.text({ key: `device-report.chart.${key}`, ...(vars !== undefined ? { vars } : {}) })
  const na = texts.text({ key: 'device-report.na' })
  /** `DD/MM HH:MM`, in the zone of the report. */
  const clockOf = (atMs: number): string => {
    const [, month = '', day = ''] = isoDayText(atMs, ctx.timezone).split('-')
    return `${day}/${month} ${hourText(atMs, ctx.timezone)}`
  }

  const energySpec: readonly EnergySpec[] = [
    { key: 'produced', line: report.producedKwh, tone: 'solar' },
    { key: 'house', line: report.houseKwh, tone: 'house' },
    { key: 'imported', line: report.importedKwh, tone: 'grid' },
    { key: 'exported', line: report.exportedKwh, tone: 'export' },
    { key: 'heatPump', line: report.heatPumpKwh, tone: 'heat' },
    { key: 'charged', line: report.chargedKwh, tone: 'battery' },
    { key: 'discharged', line: report.dischargedKwh, tone: 'battery' },
  ]
  const energy: ChartBarRow[] = energySpec
    .filter(({ line }) => line.kind !== 'absent')
    .map(({ key, line, tone }) => ({
      label: t(`energy.${key}`),
      valueText: lineText(texts, line, 'kWh', na),
      value: valueOf(line),
      tone,
    }))

  const s = report.shares
  const hasBattery = [report.chargedKwh, report.dischargedKwh, report.socPct].some(
    (l) => l.kind !== 'absent',
  )
  const sourceSpec: readonly SourceSpec[] = [
    { key: 'solar', share: s.houseFromSolarPct, tone: 'solar' },
    ...(hasBattery
      ? [{ key: 'battery', share: s.houseFromBatteryPct, tone: 'battery' as const }]
      : []),
    { key: 'grid', share: s.houseFromGridPct, tone: 'grid' },
  ]
  const sources: ChartSegment[] = sourceSpec.map(({ key, share, tone }) => ({
    label: t(`source.${key}`),
    valueText: shareText(texts, share),
    pct: share.value,
    tone,
  }))

  const batteryKnown = [report.socPct, report.storedKwh, report.capacityKwh].some(
    (l) => l.kind !== 'absent',
  )
  const battery = batteryKnown
    ? { socPct: valueOf(report.socPct), text: batterySummary(texts, report, na) }
    : null

  const dp = directionalPeaks(texts, report.peaks, ctx.windowHours, ctx.timezone)
  const peakSpec: readonly { readonly key: string; readonly fig: PeakFigure }[] = [
    { key: 'solar', fig: dp.solar },
    { key: 'house', fig: dp.house },
    { key: 'import', fig: dp.import },
    { key: 'export', fig: dp.export },
    { key: 'heatPump', fig: dp.heatPump },
    { key: 'charge', fig: dp.charge },
    { key: 'discharge', fig: dp.discharge },
  ]
  const peaks: ChartPeakRow[] = peakSpec
    .filter(({ fig }) => fig.text !== '')
    .map(({ key, fig }) => ({
      label:
        key === 'house' && hasHeatPump(report)
          ? texts.text({ key: 'device-report.peak.houseWithoutPump' })
          : t(`peak.${key}`),
      valueText: fig.at === '' ? fig.text : t('peak.at', { value: fig.text, time: fig.at }),
    }))

  const shareRows = [
    {
      key: 'heatPumpOfHouse',
      share: s.heatPumpOfHousePct,
      show: report.heatPumpKwh.kind !== 'absent',
    },
    {
      key: 'exportOfProduction',
      share: s.exportOfProductionPct,
      show: report.exportedKwh.kind !== 'absent',
    },
    {
      key: 'selfSufficiency',
      share: s.selfSufficiencyPct,
      show: s.selfSufficiencyPct.reason !== 'absent',
    },
  ]
    .filter((r) => r.show)
    .map((r) => ({ label: t(`share.${r.key}`), valueText: shareText(texts, r.share) }))

  return {
    title: texts.text({ key: 'device-report.energy.title', vars: { device: ctx.deviceName } }),
    windowLabel: t('window', {
      from: clockOf(report.window.fromMs),
      to: clockOf(report.window.toMs),
    }),
    headings: {
      energy: t('heading.energy'),
      sources: t('heading.sources'),
      battery: t('heading.battery'),
      peaks: t('heading.peaks'),
      shares: t('heading.shares'),
    },
    energy,
    sources,
    battery,
    peaks,
    shares: shareRows,
  }
}

function batterySummary(texts: NcTextCatalog, report: EnergyReport, na: string): string {
  const soc = lineText(texts, report.socPct, '%', na)
  const stored = lineText(texts, report.storedKwh, 'kWh')
  const capacity = lineText(texts, report.capacityKwh, 'kWh')
  if (stored !== '' && capacity !== '') return `${soc} (${stored} / ${capacity})`
  if (stored !== '') return `${soc} (${stored})`
  return soc
}

/** SVG → PNG bytes. Throws when the rasteriser does. */
export async function renderEnergyChartPng(input: EnergyChartInput): Promise<Uint8Array> {
  const svg = renderEnergyChartSvg(input)
  const png = await sharp(Buffer.from(svg), { density: 144 })
    .flatten({ background: '#ffffff' })
    .png()
    .toBuffer()
  return new Uint8Array(png)
}
