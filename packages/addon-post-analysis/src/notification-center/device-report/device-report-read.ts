/**
 * Reading an energy-system device's recorded history over a closed window, for
 * the scheduled energy summary (planning#1138). Pure over a small port, so it
 * is specified without a hub.
 *
 * The totals are NOT derived here: the counter sum (`counterDayTotal`) and the
 * house consumption (`energyBalance`) are the very functions the device card's
 * day view calls (`@dominevo/types`), so what the card shows and what the
 * notification says cannot disagree.
 *
 * Every value keeps THREE states apart (D393): a series the device does not have
 * is `absent` (its line is left out), a series that cannot be read — the read
 * failed, was truncated, answered nothing or lies beyond what is retained — is
 * `unknown` (rendered "n/d"), and anything else is a number. Never 0 in place of
 * a failure.
 */

import {
  counterDayTotal,
  type DeviceHistoryQueryResult,
  energyBalance,
  selfConsumptionPct,
  settleKwh,
} from '@dominevo/types'

const FIVE_MINUTES_MS = 5 * 60_000
const HOUR_MS = 3_600_000

/** Up to this many hours the 5-minute tier answers; beyond it the 1-hour tier does. */
export const DEVICE_REPORT_FINE_RESOLUTION_MAX_HOURS = 48

/** A window is at most 744 hourly or 576 five-minute points; past this the answer is truncated. */
export const DEVICE_REPORT_MAX_POINTS = 5000

export type DeviceReportResolution = '5m' | '1h'

/**
 * The window a report reads, on the grid of the tier that answers it. The store
 * reads from `bucketStartOf(tier, from)` to `to` INCLUSIVE, so a window is only
 * the buckets it says when `fromMs` is on the grid (rounded UP) and `toMs` is on
 * the grid (rounded DOWN) and the read asks for `toMs - 1`. `fromMs` / `toMs` are
 * the window actually used: the body and the log state them, never the schedule's.
 */
export interface DeviceReportWindow {
  readonly fromMs: number
  /** Exclusive: the bucket that STARTS at `toMs` is outside the window. */
  readonly toMs: number
  readonly resolution: DeviceReportResolution
}

const TIER_WIDTH_MS: Readonly<Record<DeviceReportResolution, number>> = {
  '5m': FIVE_MINUTES_MS,
  '1h': HOUR_MS,
}

/** The closed schedule window's end and N hours back, aligned inward to whole buckets of the answering tier. */
export function deviceReportWindow(windowEndMs: number, windowHours: number): DeviceReportWindow {
  const resolution: DeviceReportResolution =
    windowHours <= DEVICE_REPORT_FINE_RESOLUTION_MAX_HOURS ? '5m' : '1h'
  const width = TIER_WIDTH_MS[resolution]
  const toMs = Math.floor(windowEndMs / width) * width
  return { fromMs: Math.ceil((toMs - windowHours * HOUR_MS) / width) * width, toMs, resolution }
}

/** The series of a device, as the report needs to find them. */
export interface DeviceReportSeriesInfo {
  readonly key: string
  readonly scope: string
}

/** What the producer reads: `device-history` through `ctx.api`, hub-only. */
export interface DeviceReportHistoryPort {
  listSeries(deviceId: number): Promise<readonly DeviceReportSeriesInfo[]>
  query(input: DeviceReportQueryInput): Promise<DeviceHistoryQueryResult>
}

/** One series read: `to` is INCLUSIVE, as the store reads it. */
export interface DeviceReportQueryInput {
  readonly deviceId: number
  readonly key: string
  readonly from: number
  readonly to: number
  readonly resolution: DeviceReportResolution
}

export type ReportLine =
  | { readonly kind: 'absent' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'value'; readonly value: number }

const ABSENT: ReportLine = { kind: 'absent' }
const UNKNOWN: ReportLine = { kind: 'unknown' }
const valueOf = (value: number): ReportLine => ({ kind: 'value', value })
const numberOf = (line: ReportLine): number | null => (line.kind === 'value' ? line.value : null)

export interface EnergyReport {
  readonly window: DeviceReportWindow
  readonly producedKwh: ReportLine
  readonly exportedKwh: ReportLine
  readonly importedKwh: ReportLine
  /** The card's balance: produced + imported − exported + discharged − charged. */
  readonly houseKwh: ReportLine
  readonly heatPumpKwh: ReportLine
  readonly chargedKwh: ReportLine
  readonly dischargedKwh: ReportLine
  readonly selfConsumptionPct: ReportLine
  readonly socPct: ReportLine
  readonly storedKwh: ReportLine
  readonly capacityKwh: ReportLine
  /** Series that exist but whose read THREW — the cause is the history, not the device. */
  readonly failedReads: number
}

/** True when at least one line carries a number: otherwise there is nothing to say. */
export function reportHasValue(report: EnergyReport): boolean {
  return [
    report.producedKwh,
    report.exportedKwh,
    report.importedKwh,
    report.houseKwh,
    report.heatPumpKwh,
    report.chargedKwh,
    report.dischargedKwh,
    report.socPct,
    report.storedKwh,
    report.capacityKwh,
  ].some((line) => line.kind === 'value')
}

const PREFIX = 'cap:energy-system.'
const keyOf = (field: string): string => `${PREFIX}${field}`

const COUNTERS = {
  produced: 'solar.energyKwh',
  imported: 'grid.importKwh',
  exported: 'grid.exportKwh',
  heatPump: 'heatPump.energyKwh',
  charged: 'storage.chargedKwh',
  discharged: 'storage.dischargedKwh',
} as const
const GAUGES = {
  soc: 'storage.stateOfChargePct',
  stored: 'storage.storedKwh',
  capacity: 'storage.capacityKwh',
} as const

/** The gauge's held value at the window end: the last point's `last`, else the value held before it. */
function gaugeValue(result: DeviceHistoryQueryResult): number | null {
  const series = result.series[0]
  if (series === undefined) return null
  const final = series.points[series.points.length - 1]
  return final?.last ?? series.before?.value ?? null
}

interface ReadOutcome {
  readonly line: ReportLine
  readonly threw: boolean
}

/**
 * Reads the whole energy summary of a device. A failed `listSeries` THROWS: the
 * caller keeps the window owed and retries; every later failure is one line's
 * `unknown`.
 */
export async function readEnergyReport(
  port: DeviceReportHistoryPort,
  deviceId: number,
  window: DeviceReportWindow,
): Promise<EnergyReport> {
  const listed = await port.listSeries(deviceId)
  const has = (field: string): boolean =>
    listed.some((info) => info.key === keyOf(field) && info.scope === '')

  const read = async (
    field: string,
    interpret: (result: DeviceHistoryQueryResult) => number | null,
  ): Promise<ReadOutcome> => {
    if (!has(field)) return { line: ABSENT, threw: false }
    try {
      const result = await port.query({
        deviceId,
        key: keyOf(field),
        from: window.fromMs,
        // Inclusive in the store: the bucket starting at `toMs` is after the window.
        to: window.toMs - 1,
        resolution: window.resolution,
      })
      // A truncated answer sums part of the window; a different tier is not the one asked for.
      if (result.truncated || result.resolution !== window.resolution) {
        return { line: UNKNOWN, threw: false }
      }
      const value = interpret(result)
      return { line: value === null ? UNKNOWN : valueOf(value), threw: false }
    } catch {
      return { line: UNKNOWN, threw: true }
    }
  }
  const counter = (field: string): Promise<ReadOutcome> =>
    read(field, (result) => settleKwh(counterDayTotal(result, window.fromMs)))

  const [produced, imported, exported, heatPump, charged, discharged, soc, stored, capacity] =
    await Promise.all([
      counter(COUNTERS.produced),
      counter(COUNTERS.imported),
      counter(COUNTERS.exported),
      counter(COUNTERS.heatPump),
      counter(COUNTERS.charged),
      counter(COUNTERS.discharged),
      read(GAUGES.soc, gaugeValue),
      read(GAUGES.stored, gaugeValue),
      read(GAUGES.capacity, gaugeValue),
    ])

  // The card's rule: any recorded `storage.*` series means the system has a battery.
  const hasStorage = listed.some((info) => info.key.startsWith(keyOf('storage.')))
  const hasHeatPump = has(COUNTERS.heatPump)
  const balance = energyBalance(
    {
      producedKwh: numberOf(produced.line),
      importedKwh: numberOf(imported.line),
      exportedKwh: numberOf(exported.line),
      chargedKwh: numberOf(charged.line),
      dischargedKwh: numberOf(discharged.line),
      heatPumpKwh: numberOf(heatPump.line),
      hasStorage,
    },
    hasHeatPump,
  )
  const hasBalanceInputs = [produced, imported, exported].some((o) => o.line.kind !== 'absent')
  const houseKwh: ReportLine = !hasBalanceInputs
    ? ABSENT
    : balance.consumptionKwh === null
      ? UNKNOWN
      : valueOf(balance.consumptionKwh)
  const selfConsumption = selfConsumptionPct(numberOf(produced.line), numberOf(exported.line))
  const outcomes = [
    produced,
    imported,
    exported,
    heatPump,
    charged,
    discharged,
    soc,
    stored,
    capacity,
  ]
  return {
    window,
    producedKwh: produced.line,
    exportedKwh: exported.line,
    importedKwh: imported.line,
    houseKwh,
    heatPumpKwh: heatPump.line,
    chargedKwh: charged.line,
    dischargedKwh: discharged.line,
    selfConsumptionPct:
      produced.line.kind === 'absent'
        ? ABSENT
        : selfConsumption === null
          ? UNKNOWN
          : valueOf(selfConsumption),
    socPct: soc.line,
    storedKwh: stored.line,
    capacityKwh: capacity.line,
    failedReads: outcomes.filter((o) => o.threw).length,
  }
}
