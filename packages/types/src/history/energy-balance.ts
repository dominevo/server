/**
 * The ONE derivation of an energy system's period totals from recorded counters
 * and of its balance (what the house consumed). The device card (day view) and the
 * scheduled energy summary both call it, so what a card shows and what a
 * notification says cannot disagree. Pure. Null is "unknown", never 0 (D393).
 */
import type { DeviceHistoryQueryResult } from '../capabilities/device-history.cap.js'
import type { EnergySystemStatus } from '../capabilities/energy-system.cap.js'

/** A flat counter counts as 0 only when it was read within this long before the window. */
const FLAT_COUNTER_MAX_AGE_MS = 24 * 3_600_000

/**
 * The kWh a recorded counter grew by over a read: the sum of its points'
 * `delta`. A counter that was read but did not move (no point carries a delta,
 * and the value held before the window is known) grew by 0. Null when nothing
 * was read at all: no series, a window with no recording, a failed read (D393).
 *
 * `stillSinceMs` ({@link stillCounters}): when its last value was written, when it is proven to
 * stand there now. A value older than the window that still stands did not grow in it, whatever its age.
 */
export function counterDayTotal(
  result: DeviceHistoryQueryResult | undefined,
  windowFrom: number,
  stillSinceMs: number | null = null,
): number | null {
  const series = result?.series[0]
  if (series === undefined) return null
  let total: number | null = null
  for (const p of series.points) if (p.delta !== null) total = (total ?? 0) + p.delta
  if (total !== null) return total
  const before = series.before
  if (before === null || before.value === null) return null
  // A counter last read long before the window is a dead sensor, not a still one.
  const isRecent = windowFrom - before.t <= FLAT_COUNTER_MAX_AGE_MS
  return isRecent || (stillSinceMs !== null && stillSinceMs < windowFrom) ? 0 : null
}

/** A recorded value and the row that wrote it. */
export interface HistoryReading {
  readonly value: number
  readonly t: number
}

/** The last value of a read up to the end of its window: its last row's, else the one held before. */
export function lastReadingOf(result: DeviceHistoryQueryResult | undefined): HistoryReading | null {
  const series = result?.series[0]
  const row = series?.points.findLast((point) => point.last !== null)
  if (row !== undefined && row.last !== null) return { value: row.last, t: row.t }
  const before = series?.before ?? null
  return before === null || before.value === null ? null : { value: before.value, t: before.t }
}

/** When a counter last moved within a read; null = it did not. */
export function lastMoveOf(result: DeviceHistoryQueryResult | undefined): number | null {
  return result?.series[0]?.points.findLast((point) => point.delta !== null)?.t ?? null
}

/** A part that wrote a row this shortly before the end of the window is alive. */
const ALIVE_MS = 3_600_000
/** The recorder's deadband for a power: a smaller move is not written. */
const REST_UNDER_W = 50
/** Counters are decimals that went through a store and a wire. */
const SAME_KWH = 1e-6

/** Whether a counter says now what its last row said. */
export const isSameKwh = (a: number, b: number): boolean => Math.abs(a - b) < SAME_KWH

/** One part of a system (the grid, a heat pump): its power and its lifetime counters. */
export interface StillCounterPart {
  /** The last recorded power up to the end of the window; null = none, or not read. */
  readonly powerLast: HistoryReading | null
  /** What it draws or gives now; null = it does not say. */
  readonly powerNowW: number | null
  readonly counters: readonly {
    readonly key: string
    /** The last recorded value up to the end of the window; null = none, or not read. */
    readonly last: HistoryReading | null
    readonly lastMoveMs: number | null
    /** What the counter says now, read at the end of the window or later. */
    readonly now: number | null
  }[]
}

/**
 * The counters of a part that stand now where they stood at their last row, and since when. The
 * history writes a counter only when it moves, so one that is still leaves no row for days, like one
 * that died. It is still when it says the same value now AND its part was heard: a power or a
 * counter of it wrote a row in the last hour of the window, or the whole part is at rest and says
 * exactly what it said. Anything else proves nothing (D393).
 */
export function stillCounters(
  { powerLast, powerNowW, counters }: StillCounterPart,
  windowTo: number,
): ReadonlyMap<string, number> {
  const still = counters.flatMap(({ key, last, now }): (readonly [string, number])[] =>
    last !== null && now !== null && isSameKwh(last.value, now) ? [[key, last.t]] : [],
  )
  const wasHeard = [powerLast?.t ?? null, ...counters.map((own) => own.lastMoveMs)].some(
    (t) => t !== null && t >= windowTo - ALIVE_MS,
  )
  const isAtRest =
    powerLast !== null &&
    powerNowW !== null &&
    Math.abs(powerLast.value) < REST_UNDER_W &&
    Math.abs(powerNowW - powerLast.value) < REST_UNDER_W &&
    still.length === counters.length
  return new Map(wasHeard || isAtRest ? still : [])
}

/** The parts of an energy system: the series of their power, and of their lifetime counters. */
export const ENERGY_PARTS = [
  { powerField: 'solar.powerW', counterFields: ['solar.energyKwh'] },
  { powerField: 'grid.powerW', counterFields: ['grid.importKwh', 'grid.exportKwh'] },
  { powerField: 'house.powerW', counterFields: ['house.energyKwh'] },
  { powerField: 'heatPump.powerW', counterFields: ['heatPump.energyKwh'] },
  { powerField: 'storage.powerW', counterFields: ['storage.chargedKwh', 'storage.dischargedKwh'] },
] as const

/** What the system says now, by the field of its history series; null = it does not say. */
export function energyReadingsNow(
  status: EnergySystemStatus,
): Readonly<Record<string, number | null>> {
  const { solar, grid, house, heatPump, storage } = status
  return {
    'solar.powerW': solar?.powerW ?? null,
    'solar.energyKwh': solar?.energyKwh ?? null,
    'grid.powerW': grid?.powerW ?? null,
    'grid.importKwh': grid?.importKwh ?? null,
    'grid.exportKwh': grid?.exportKwh ?? null,
    'house.powerW': house?.powerW ?? null,
    'house.energyKwh': house?.energyKwh ?? null,
    'heatPump.powerW': heatPump?.powerW ?? null,
    'heatPump.energyKwh': heatPump?.energyKwh ?? null,
    'storage.powerW': storage?.powerW ?? null,
    'storage.chargedKwh': storage?.chargedKwh ?? null,
    'storage.dischargedKwh': storage?.dischargedKwh ?? null,
  }
}

/** Kills float residue (11.299999) without costing a decimal the operator may have asked for. */
export const settleKwh = (v: number | null): number | null =>
  v === null ? null : Math.round(v * 1000) / 1000

/** 1 − import / house consumption, 0..100; null unless both are known and the house consumed. */
export function selfSufficiencyPct(
  houseKwh: number | null,
  importKwh: number | null,
): number | null {
  if (houseKwh === null || importKwh === null || houseKwh <= 0) return null
  return Math.max(0, Math.min(100, (1 - importKwh / houseKwh) * 100))
}

/**
 * Self-consumption: the share of the production that was not exported, 0..100.
 * Null when the production or the export is unknown, or nothing was produced (D393).
 */
export function selfConsumptionPct(
  producedKwh: number | null,
  exportedKwh: number | null,
): number | null {
  if (producedKwh === null || exportedKwh === null || producedKwh <= 0) return null
  return Math.max(0, Math.min(100, ((producedKwh - exportedKwh) / producedKwh) * 100))
}

/** Net grid, kWh: imported − exported (+ drew, − fed). Null unless both are known. */
export function netGridKwh(importedKwh: number | null, exportedKwh: number | null): number | null {
  if (importedKwh === null || exportedKwh === null) return null
  return settleKwh(importedKwh - exportedKwh)
}

/** Shares of the consumption by origin, each 0..100. */
export interface EnergySourceSplit {
  readonly solarPct: number
  readonly batteryPct: number
  readonly gridPct: number
}

/** The period totals the energy balance reads, kWh; null = that counter is unknown. */
export interface EnergyBalanceInput {
  readonly producedKwh: number | null
  readonly importedKwh: number | null
  readonly exportedKwh: number | null
  readonly chargedKwh: number | null
  readonly dischargedKwh: number | null
  readonly heatPumpKwh: number | null
  /** The system has a battery: its two counters must be known, a missing pair is not 0. */
  readonly hasStorage: boolean
}

export interface EnergyBalance {
  /** produced + imported − exported + discharged − charged; null when an input is unknown. */
  readonly consumptionKwh: number | null
  /** The consumption minus the heat pump, floored at 0. */
  readonly householdKwh: number | null
  /** 1 − imported / consumption, 0..100. */
  readonly selfSufficiencyPct: number | null
  readonly sources: EnergySourceSplit | null
}

/**
 * produced + imported − exported + discharged − charged. The storage counters
 * are both absent only for a system without storage (no contribution); a system
 * with storage needs both, and one known alone is an unknown balance (D393).
 */
export function balanceConsumptionKwh(input: EnergyBalanceInput): number | null {
  const { producedKwh: p, importedKwh: i, exportedKwh: x, chargedKwh: c, dischargedKwh: d } = input
  if (p === null || i === null || x === null || (c === null) !== (d === null)) return null
  if (input.hasStorage && c === null) return null
  return p + i - x + (d ?? 0) - (c ?? 0)
}

const share = (kwh: number, of: number): number => Math.max(0, Math.min(100, (kwh / of) * 100))

/**
 * The energy balance of a period: what was consumed and where it came from. The
 * storage counters are both absent for a system without storage (no
 * contribution); only one of them known is an unknown balance (D393).
 */
export function energyBalance(input: EnergyBalanceInput, hasHeatPump: boolean): EnergyBalance {
  const { producedKwh: p, importedKwh: i, exportedKwh: x, chargedKwh: c, dischargedKwh: d } = input
  const consumption = balanceConsumptionKwh(input)
  const household =
    consumption === null
      ? null
      : !hasHeatPump
        ? consumption
        : input.heatPumpKwh === null
          ? null
          : Math.max(0, consumption - input.heatPumpKwh)
  const sources =
    consumption === null || consumption <= 0 || p === null || i === null || x === null
      ? null
      : {
          solarPct: share(Math.max(0, p - x - (c ?? 0)), consumption),
          batteryPct: share(d ?? 0, consumption),
          gridPct: share(i, consumption),
        }
  return {
    consumptionKwh: settleKwh(consumption),
    householdKwh: settleKwh(household),
    selfSufficiencyPct: selfSufficiencyPct(consumption, i),
    sources,
  }
}
