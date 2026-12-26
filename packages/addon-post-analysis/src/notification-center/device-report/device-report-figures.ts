/**
 * The peak and share figures of an energy summary as TEXT — the template
 * variables and the chart rows read the same strings, so the notification and the
 * picture cannot disagree (planning#502).
 *
 * A figure the device has no series for is "" (the line is left out); one it has
 * but could not read is "n/d" (D393), never a 0.
 */

import { dayText, hourText } from '../hour-text.js'
import type { NcTextCatalog } from '../text-catalog.js'
import type { EnergyPeaks, EnergyReport, PeakLine, PowerPeaks } from './device-report-read.js'
import type { Share } from './device-report-shares.js'

const KILO = 1000

/** "850 W" under a kilowatt, "4,2 kW" from it, in the catalog's language. */
export function powerText(texts: NcTextCatalog, watts: number): string {
  const abs = Math.abs(watts)
  const nf = (digits: number, v: number): string =>
    new Intl.NumberFormat(texts.language, { maximumFractionDigits: digits }).format(v)
  return abs >= KILO ? `${nf(1, watts / KILO)} kW` : `${nf(0, watts)} W`
}

const DAY_HOURS = 24

/** `13:05` inside a day-long window, `8 dic 13:05` over several days, in the zone of the site. */
export function reportTimeText(
  texts: NcTextCatalog,
  atMs: number,
  windowHours: number,
  timezone?: string,
): string {
  const clock = hourText(atMs, timezone)
  return windowHours <= DAY_HOURS ? clock : `${dayText(texts.language, atMs, timezone)} ${clock}`
}

/** One transform of a peak's value: the card's sign conventions are folded here, once. */
type PeakValue = (w: number) => number

const asIs: PeakValue = (w) => w
/** A direction that never happened is 0 W of that direction, not a failure: clamp at 0. */
const positiveOnly: PeakValue = (w) => Math.max(0, w)
const negatedPositive: PeakValue = (w) => Math.max(0, -w)

export interface PeakFigure {
  /** "n/d" for unknown, "" for absent, else the formatted power. */
  readonly text: string
  /** "" unless a value with a time. */
  readonly at: string
  readonly valueW: number | null
}

export function peakFigure(
  texts: NcTextCatalog,
  line: PeakLine,
  windowHours: number,
  timezone?: string,
  transform: PeakValue = asIs,
): PeakFigure {
  if (line.kind === 'absent') return { text: '', at: '', valueW: null }
  if (line.kind === 'unknown') {
    return { text: texts.text({ key: 'device-report.na' }), at: '', valueW: null }
  }
  const watts = transform(line.valueW)
  return {
    text: powerText(texts, watts),
    // A clamped 0 is "never happened"; it has no time to state.
    at:
      watts === 0 && line.valueW !== 0
        ? ''
        : reportTimeText(texts, line.atMs, windowHours, timezone),
    valueW: watts,
  }
}

const SERIES = ['solar', 'house', 'grid', 'heatPump', 'storage'] as const

/** Every `<series>Max/Min` (+`At`) variable, signed as the series is recorded. */
export function peakVars(
  texts: NcTextCatalog,
  peaks: EnergyPeaks,
  windowHours: number,
  timezone?: string,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const series of SERIES) {
    const pair: PowerPeaks = peaks[series]
    const max = peakFigure(texts, pair.max, windowHours, timezone)
    const min = peakFigure(texts, pair.min, windowHours, timezone)
    out[`${series}Max`] = max.text
    out[`${series}MaxAt`] = max.at
    out[`${series}Min`] = min.text
    out[`${series}MinAt`] = min.at
  }
  return out
}

/** Whether the system meters a heat pump: then the meter of the house leaves it out. */
export const hasHeatPump = ({ heatPumpKwh, shares }: EnergyReport): boolean =>
  heatPumpKwh.kind !== 'absent' || shares.heatPumpOfHousePct.reason !== 'absent'

/** The directional peaks the chart and the friendly variables name. */
export interface DirectionalPeaks {
  readonly solar: PeakFigure
  readonly house: PeakFigure
  readonly import: PeakFigure
  readonly export: PeakFigure
  readonly heatPump: PeakFigure
  readonly charge: PeakFigure
  readonly discharge: PeakFigure
}

export function directionalPeaks(
  texts: NcTextCatalog,
  peaks: EnergyPeaks,
  windowHours: number,
  timezone?: string,
): DirectionalPeaks {
  const f = (line: PeakLine, t: PeakValue): PeakFigure =>
    peakFigure(texts, line, windowHours, timezone, t)
  return {
    solar: f(peaks.solar.max, asIs),
    house: f(peaks.house.max, asIs),
    heatPump: f(peaks.heatPump.max, asIs),
    // grid: + importing, - exporting
    import: f(peaks.grid.max, positiveOnly),
    export: f(peaks.grid.min, negatedPositive),
    // storage: + charging, - discharging
    charge: f(peaks.storage.max, positiveOnly),
    discharge: f(peaks.storage.min, negatedPositive),
  }
}

export function directionalPeakVars(
  texts: NcTextCatalog,
  peaks: EnergyPeaks,
  windowHours: number,
  timezone?: string,
): Record<string, string> {
  const d = directionalPeaks(texts, peaks, windowHours, timezone)
  return {
    peakSolar: d.solar.text,
    peakSolarAt: d.solar.at,
    peakHouse: d.house.text,
    peakHouseAt: d.house.at,
    peakImport: d.import.text,
    peakImportAt: d.import.at,
    peakExport: d.export.text,
    peakExportAt: d.export.at,
    peakHeatPump: d.heatPump.text,
    peakHeatPumpAt: d.heatPump.at,
    peakCharge: d.charge.text,
    peakChargeAt: d.charge.at,
    peakDischarge: d.discharge.text,
    peakDischargeAt: d.discharge.at,
  }
}

/** "56,3 %" or "n/d". */
export function shareText(texts: NcTextCatalog, share: Share): string {
  if (share.value === null) {
    return share.reason === 'absent' ? '' : texts.text({ key: 'device-report.na' })
  }
  const n = new Intl.NumberFormat(texts.language, { maximumFractionDigits: 1 }).format(share.value)
  return `${n} %`
}

export function shareVars(texts: NcTextCatalog, report: EnergyReport): Record<string, string> {
  const s = report.shares
  return {
    houseFromSolar: shareText(texts, s.houseFromSolarPct),
    houseFromBattery: shareText(texts, s.houseFromBatteryPct),
    houseFromGrid: shareText(texts, s.houseFromGridPct),
    heatPumpOfHouse: shareText(texts, s.heatPumpOfHousePct),
    exportOfProduction: shareText(texts, s.exportOfProductionPct),
    selfSufficiency: shareText(texts, s.selfSufficiencyPct),
  }
}
