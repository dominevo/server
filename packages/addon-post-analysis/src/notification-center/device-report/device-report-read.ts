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
  lastReadingOf,
  selfConsumptionPct,
  settleKwh,
} from '@dominevo/types'
import {
  type CounterRead,
  NO_PROOF,
  type PartReads,
  type PowerTrace,
  type ReadWindow,
  uncoveredReason,
} from './device-report-coverage.js'
import { type CurvePart, powerCurve } from './device-report-curve.js'
import {
  PART_NAMES,
  type PartName,
  type PartProof,
  provePart,
  type ReportEvidence,
  usableLive,
  type WindowProofs,
} from './device-report-proof.js'
import { computeEnergyShares, type EnergyShares } from './device-report-shares.js'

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
  /** `raw` only for the few minutes between the window and now. */
  readonly resolution: DeviceReportResolution | 'raw'
}

export type ReportLine =
  | { readonly kind: 'absent' }
  | { readonly kind: 'unknown' }
  | { readonly kind: 'value'; readonly value: number }

/**
 * A power extreme of a gauge series over the window. `unknown` carries its reason
 * (D393): the read failed, was truncated, or the series recorded nothing in it.
 * `atMs` is the START of the history bucket that held the extreme — the points
 * carry no finer time, so the report never claims one.
 */
export type PeakUnknownReason = 'read-failed' | 'truncated' | 'no-history'
export type PeakLine =
  | { readonly kind: 'absent' }
  | { readonly kind: 'unknown'; readonly reason: PeakUnknownReason }
  | { readonly kind: 'value'; readonly valueW: number; readonly atMs: number }

/** The highest and lowest reading of one power series. */
export interface PowerPeaks {
  readonly max: PeakLine
  readonly min: PeakLine
}

/** `grid` is + importing, - exporting; `storage` is + charging, - discharging. */
export interface EnergyPeaks {
  readonly solar: PowerPeaks
  readonly house: PowerPeaks
  readonly grid: PowerPeaks
  readonly heatPump: PowerPeaks
  readonly storage: PowerPeaks
}

const ABSENT_PEAKS: PowerPeaks = { max: { kind: 'absent' }, min: { kind: 'absent' } }

const ABSENT: ReportLine = { kind: 'absent' }
const UNKNOWN: ReportLine = { kind: 'unknown' }
const valueOf = (value: number): ReportLine => ({ kind: 'value', value })
const numberOf = (line: ReportLine): number | null => (line.kind === 'value' ? line.value : null)

export interface EnergyReport {
  readonly window: DeviceReportWindow
  readonly producedKwh: ReportLine
  readonly exportedKwh: ReportLine
  readonly importedKwh: ReportLine
  /**
   * The card's balance: produced + imported − exported + discharged − charged. A system that does
   * not meter all of production, import and export has the house's own counter, or no line. That
   * counter leaves the heat pump out (`energy-system`), so the pump is added: this is the whole.
   */
  readonly houseKwh: ReportLine
  readonly heatPumpKwh: ReportLine
  readonly chargedKwh: ReportLine
  readonly dischargedKwh: ReportLine
  readonly selfConsumptionPct: ReportLine
  readonly socPct: ReportLine
  readonly storedKwh: ReportLine
  readonly capacityKwh: ReportLine
  /** Power extremes of the window, from the history points' `max` / `min`. */
  readonly peaks: EnergyPeaks
  /** The power of the sun and the house over the window, part by part; empty without either. */
  readonly curve: readonly CurvePart[]
  /** The house of the curve is without its heat pump, which could not be read. */
  readonly curveOmitsHeatPump?: boolean
  /** Why the totals do not cover the whole window, for the log; null when they do. */
  readonly uncovered: string | null
  /** Percentages derived from the totals above; each null carries its reason. */
  readonly shares: EnergyShares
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
  house: 'house.energyKwh',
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

const POWER_SERIES = {
  solar: 'solar.powerW',
  house: 'house.powerW',
  grid: 'grid.powerW',
  heatPump: 'heatPump.powerW',
  storage: 'storage.powerW',
} as const

/** The extremes of one power series' points; `atMs` is the bucket start of the extreme. */
export function peaksOf(result: DeviceHistoryQueryResult): PowerPeaks {
  const points = result.series[0]?.points ?? []
  let max: PeakLine = { kind: 'unknown', reason: 'no-history' }
  let min: PeakLine = { kind: 'unknown', reason: 'no-history' }
  for (const p of points) {
    if (!Number.isFinite(p.max) || !Number.isFinite(p.min)) continue
    if (max.kind !== 'value' || p.max > max.valueW)
      max = { kind: 'value', valueW: p.max, atMs: p.t }
    if (min.kind !== 'value' || p.min < min.valueW)
      min = { kind: 'value', valueW: p.min, atMs: p.t }
  }
  return { max, min }
}

interface ReadOutcome {
  readonly line: ReportLine
  readonly threw: boolean
  /** How a counter was read; null for a series the device does not have. */
  readonly counter: CounterRead | null
  /** What was answered, to be read again with what the counter says now; null = not readable. */
  readonly result: DeviceHistoryQueryResult | null
}

interface PowerOutcome {
  readonly peaks: PowerPeaks
  readonly trace: PowerTrace
  readonly threw: boolean
}

const unreadCounter = (key: string, kind: 'failed' | 'cut'): CounterRead => ({
  key,
  kind,
  beforeMs: null,
  moves: [],
  stepKwh: 0,
  last: null,
})

type HeldBefore = DeviceHistoryQueryResult['series'][number]['before']

const heldBefore = (before: HeldBefore): { value: number; t: number } | null =>
  before === null || before.value === null ? null : { value: before.value, t: before.t }

/** Meters show up to a few decimals. */
const MAX_DECIMALS = 3
const FLOAT_ERROR = 1e-6

/** The last digit that these readings of one counter show. */
function stepOf(values: readonly number[]): number {
  for (let decimals = 0; decimals < MAX_DECIMALS; decimals += 1) {
    const step = 10 ** -decimals
    if (values.every((value) => Math.abs(value - Math.round(value / step) * step) < FLOAT_ERROR))
      return step
  }
  return 10 ** -MAX_DECIMALS
}

function counterOf(key: string, result: DeviceHistoryQueryResult): CounterRead {
  const [own] = result.series
  const before = heldBefore(own?.before ?? null)
  const values = (own?.points ?? []).flatMap(({ last }) => (last === null ? [] : [last]))
  return {
    key,
    kind: 'read',
    beforeMs: before?.t ?? null,
    last: lastReadingOf(result),
    moves: (own?.points ?? []).flatMap(({ t, delta }) => (delta === null ? [] : [{ t, delta }])),
    stepKwh: stepOf(before === null ? values : [before.value, ...values]),
  }
}

/** The totals of a system whose house is not worked out: its own counter, and its heat pump. */
function meteredHouse(house: ReportLine, hasHeatPump: boolean, heatPump: ReportLine): ReportLine {
  if (house.kind !== 'value' || !hasHeatPump) return house
  if (heatPump.kind !== 'value') return UNKNOWN
  const total = settleKwh(house.value + heatPump.value)
  return total === null ? UNKNOWN : valueOf(total)
}

const NOT_THERE: ReadOutcome = { line: ABSENT, threw: false, counter: null, result: null }

/** A window that was read, and what it proves about the one before it. */
export interface EnergyWindow {
  readonly report: EnergyReport
  readonly proofs: WindowProofs
}

/** {@link readEnergyWindow} without what it proves. */
export async function readEnergyReport(
  port: DeviceReportHistoryPort,
  deviceId: number,
  window: DeviceReportWindow,
  evidence?: ReportEvidence,
): Promise<EnergyReport> {
  return (await readEnergyWindow(port, deviceId, window, evidence)).report
}

/**
 * Reads the whole energy summary of a device. A failed `listSeries` THROWS: the
 * caller keeps the window owed and retries; every later failure is one line's
 * `unknown`.
 */
export async function readEnergyWindow(
  port: DeviceReportHistoryPort,
  deviceId: number,
  window: DeviceReportWindow,
  evidence: ReportEvidence = { nowMs: window.toMs, live: null },
): Promise<EnergyWindow> {
  const listed = await port.listSeries(deviceId)
  const has = (field: string): boolean =>
    listed.some((info) => info.key === keyOf(field) && info.scope === '')

  /**
   * The 5-minute rows are kept for 30 days and the hours for a year: the value a pump holds since
   * spring is only in the hours.
   */
  const ask = async (field: string): Promise<DeviceHistoryQueryResult> => {
    const input = {
      deviceId,
      key: keyOf(field),
      from: window.fromMs,
      // Inclusive in the store: the bucket starting at `toMs` is after the window.
      to: window.toMs - 1,
      resolution: window.resolution,
    }
    const result = await port.query(input)
    const [series] = result.series
    const isEmpty = series === undefined || (series.points.length === 0 && series.before === null)
    if (window.resolution !== '5m' || result.truncated || !isEmpty) return result
    const [older] = (await port.query({ ...input, resolution: '1h' })).series
    if (older === undefined || older.before === null) return result
    return { ...result, series: [{ ...older, points: [] }] }
  }

  const read = async (
    field: string,
    interpret: (result: DeviceHistoryQueryResult) => number | null,
  ): Promise<ReadOutcome> => {
    if (!has(field)) return NOT_THERE
    try {
      const result = await ask(field)
      // A truncated answer sums part of the window; a different tier is not the one asked for.
      if (result.truncated || result.resolution !== window.resolution) {
        return { line: UNKNOWN, threw: false, counter: unreadCounter(field, 'cut'), result: null }
      }
      const value = interpret(result)
      return {
        line: value === null ? UNKNOWN : valueOf(value),
        threw: false,
        counter: counterOf(field, result),
        result,
      }
    } catch {
      return { line: UNKNOWN, threw: true, counter: unreadCounter(field, 'failed'), result: null }
    }
  }
  const counter = (field: string): Promise<ReadOutcome> =>
    read(field, (result) => settleKwh(counterDayTotal(result, window.fromMs)))

  const readPower = async (field: string): Promise<PowerOutcome> => {
    if (!has(field)) return { peaks: ABSENT_PEAKS, trace: { kind: 'absent' }, threw: false }
    const unread = (reason: PeakUnknownReason, threw: boolean): PowerOutcome => ({
      peaks: { max: { kind: 'unknown', reason }, min: { kind: 'unknown', reason } },
      trace: { kind: 'unknown' },
      threw,
    })
    try {
      const result = await ask(field)
      if (result.truncated || result.resolution !== window.resolution) {
        return unread('truncated', false)
      }
      const series = result.series[0]
      return {
        peaks: peaksOf(result),
        trace: {
          kind: 'read',
          points: series?.points ?? [],
          held: heldBefore(series?.before ?? null),
        },
        threw: false,
      }
    } catch {
      return unread('read-failed', true)
    }
  }

  const [producedRead, importedRead, exportedRead, heatPumpRead, chargedRead, dischargedRead] =
    await Promise.all([
      counter(COUNTERS.produced),
      counter(COUNTERS.imported),
      counter(COUNTERS.exported),
      counter(COUNTERS.heatPump),
      counter(COUNTERS.charged),
      counter(COUNTERS.discharged),
    ])
  const [soc, stored, capacity] = await Promise.all([
    read(GAUGES.soc, gaugeValue),
    read(GAUGES.stored, gaugeValue),
    read(GAUGES.capacity, gaugeValue),
  ])
  const [solarPk, housePk, gridPk, heatPumpPk, storagePk] = await Promise.all([
    readPower(POWER_SERIES.solar),
    readPower(POWER_SERIES.house),
    readPower(POWER_SERIES.grid),
    readPower(POWER_SERIES.heatPump),
    readPower(POWER_SERIES.storage),
  ])
  const houseRead = await counter(COUNTERS.house)

  const readWindow: ReadWindow = {
    fromMs: window.fromMs,
    toMs: window.toMs,
    bucketMs: TIER_WIDTH_MS[window.resolution],
    ...(evidence.isDark === undefined ? {} : { isDark: evidence.isDark }),
  }
  const live = usableLive(evidence, readWindow)
  const wrotePowerSince = (name: PartName) => async (): Promise<boolean> => {
    try {
      const { series } = await port.query({
        deviceId,
        key: keyOf(POWER_SERIES[name]),
        from: window.toMs,
        to: evidence.nowMs,
        resolution: 'raw',
      })
      return (series[0]?.points.length ?? 0) > 0
    } catch {
      return true
    }
  }
  const partOf = async (
    name: PartName,
    kind: PartReads['kind'],
    { trace }: PowerOutcome,
    ...outcomes: readonly ReadOutcome[]
  ): Promise<{ readonly reads: PartReads; readonly own: PartProof }> => {
    const counters = outcomes.flatMap((own) => (own.counter === null ? [] : [own.counter]))
    const reads = { name, kind, power: trace, counters, proof: NO_PROOF }
    const own = await provePart(name, reads, live, readWindow, wrotePowerSince(name))
    const proof = evidence.after?.power[name] ?? { sinceMs: own.sinceMs, next: null }
    return { reads: { ...reads, proof }, own }
  }
  const [solarPart, gridPart, storagePart, housePart, heatPumpPart] = await Promise.all([
    partOf('solar', 'sun', solarPk, producedRead),
    partOf('grid', 'machine', gridPk, importedRead, exportedRead),
    partOf('storage', 'machine', storagePk, chargedRead, dischargedRead),
    partOf('house', 'load', housePk, houseRead),
    partOf('heatPump', 'machine', heatPumpPk, heatPumpRead),
  ])
  const proven = {
    solar: solarPart,
    grid: gridPart,
    storage: storagePart,
    house: housePart,
    heatPump: heatPumpPart,
  }
  const parts = {
    solar: solarPart.reads,
    grid: gridPart.reads,
    storage: storagePart.reads,
    house: housePart.reads,
    heatPump: heatPumpPart.reads,
  }
  const still =
    evidence.after?.still ?? new Map(PART_NAMES.flatMap((name) => [...proven[name].own.still]))
  /** A counter that has not moved for days grew by 0 when it still stands at its last value now. */
  const settled = (outcome: ReadOutcome): ReadOutcome => {
    const { counter: own, line, result } = outcome
    if (line.kind !== 'unknown' || own === null || result === null) return outcome
    const total = counterDayTotal(result, window.fromMs, still.get(own.key) ?? null)
    return total === null ? outcome : { ...outcome, line: valueOf(total) }
  }
  const produced = settled(producedRead)
  const imported = settled(importedRead)
  const exported = settled(exportedRead)
  const heatPump = settled(heatPumpRead)
  const charged = settled(chargedRead)
  const discharged = settled(dischargedRead)
  const houseCounter = settled(houseRead)
  /** A part proven at rest all along had no peak: that is not one nobody could read. */
  const peaksFor = (name: PartName, { peaks, trace }: PowerOutcome): PowerPeaks => {
    const { sinceMs } = parts[name].proof
    const isAtRest =
      trace.kind === 'read' &&
      trace.points.length === 0 &&
      sinceMs !== null &&
      sinceMs < window.fromMs
    return isAtRest ? ABSENT_PEAKS : peaks
  }

  // The card's rule: any recorded `storage.*` series means the system has a battery.
  const hasStorage = listed.some((info) => info.key.startsWith(keyOf('storage.')))
  const hasHeatPump = listed.some((info) => info.key.startsWith(keyOf('heatPump.')))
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
  const isBalanced = [produced, imported, exported].every((o) => o.line.kind !== 'absent')
  const houseKwh: ReportLine = !isBalanced
    ? meteredHouse(houseCounter.line, hasHeatPump, heatPump.line)
    : balance.consumptionKwh === null
      ? UNKNOWN
      : valueOf(balance.consumptionKwh)
  // Without a battery, "charged" and "discharged" are a true 0, not a failed read; WITH one
  // that recorded no counter they are unknown, and the shares that need them say so.
  const batteryTerm = (line: ReportLine): number | null =>
    line.kind === 'absent' && !hasStorage ? 0 : numberOf(line)
  const shares = computeEnergyShares({
    producedKwh: numberOf(produced.line),
    exportedKwh: numberOf(exported.line),
    importedKwh: numberOf(imported.line),
    houseKwh: numberOf(houseKwh),
    heatPumpKwh: hasHeatPump ? numberOf(heatPump.line) : null,
    hasHeatPump,
    hasOwnSource: produced.line.kind !== 'absent' || hasStorage,
    chargedKwh: batteryTerm(charged.line),
    dischargedKwh: batteryTerm(discharged.line),
  })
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
    houseCounter,
  ]
  const curve = powerCurve(readWindow, {
    ...parts,
    heatPump: hasHeatPump ? parts.heatPump : null,
  })
  const peakThrows = [solarPk, housePk, gridPk, heatPumpPk, storagePk].filter((o) => o.threw).length
  const report: EnergyReport = {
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
    peaks: {
      solar: peaksFor('solar', solarPk),
      house: peaksFor('house', housePk),
      grid: peaksFor('grid', gridPk),
      heatPump: peaksFor('heatPump', heatPumpPk),
      storage: peaksFor('storage', storagePk),
    },
    curve: curve.parts,
    curveOmitsHeatPump: curve.omitsHeatPump,
    // The totals the report compares: a house that is worked out needs neither of its own meters.
    uncovered: uncoveredReason(
      [
        parts.solar,
        parts.grid,
        parts.storage,
        ...(isBalanced ? [] : [parts.house, parts.heatPump]),
      ],
      readWindow,
    ),
    shares,
    failedReads: outcomes.filter((o) => o.threw).length + peakThrows,
  }
  const proofOf = (name: PartName) => {
    const { reads, own } = proven[name]
    const next = reads.power.kind === 'read' ? (reads.power.points[0] ?? null) : null
    return { sinceMs: own.sinceMs, next }
  }
  return {
    report,
    proofs: {
      power: {
        solar: proofOf('solar'),
        grid: proofOf('grid'),
        house: proofOf('house'),
        heatPump: proofOf('heatPump'),
        storage: proofOf('storage'),
      },
      still,
    },
  }
}
