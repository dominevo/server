/**
 * The selected day of an energy system: its local-day window, the day totals
 * read from the recorded counters, and the flow-source spans read from the
 * recorded signed powers. Pure. A day nothing recorded is null, never 0 (D393).
 */
import {
  counterDayTotal,
  type DeviceHistoryQueryResult,
  ENERGY_PARTS,
  energyBalance,
  energyReadingsNow,
  type EnergySystemStatus,
  lastMoveOf,
  lastReadingOf,
  netGridKwh,
  selfConsumptionPct,
  settleKwh as settle,
  stillCounters,
} from '@dominevo/types'
import type { TimePoint } from '../../charts/chart-data'
import { ENERGY_STILL_BELOW_W, type EnergyToday } from '../scenes/energy/model'

export interface EnergyDayWindow {
  /** Local midnight that opens the day. */
  readonly from: number
  /** Local midnight that closes it (the next day's `from`; DST-safe, so 23 to 25 h). */
  readonly to: number
}

/** The local day `offsetDays` before the day `now` falls in (0 = today). */
export function energyDayWindow(now: number, offsetDays: number): EnergyDayWindow {
  const d = new Date(now)
  const y = d.getFullYear()
  const m = d.getMonth()
  const day = d.getDate() - offsetDays
  return {
    from: new Date(y, m, day).getTime(),
    to: new Date(y, m, day + 1).getTime(),
  }
}

/**
 * The x domain a day chart draws. A past day is the whole local day. Today ends
 * at the present, or at the last recorded point when that is later, never past
 * the day's own end — so the axis stops where the data does instead of
 * stretching to a midnight that has not happened.
 */
export function energyChartRange(
  window: EnergyDayWindow,
  isToday: boolean,
  now: number,
  lastPointAt: number | null,
): EnergyDayWindow {
  if (!isToday) return window
  const end = Math.max(now, lastPointAt ?? now)
  return {
    from: window.from,
    to: Math.min(window.to, Math.max(window.from + 1, end)),
  }
}

/** What the day's counters said, kWh; each null when that counter has no reading. */
export interface EnergyDayTotals {
  readonly producedKwh: number | null
  /** Null when the system has no heat pump series. */
  readonly heatPumpKwh: number | null
  readonly importedKwh: number | null
  readonly exportedKwh: number | null
  readonly chargedKwh: number | null
  readonly dischargedKwh: number | null
}

/** A live slice may be this much older than the end of what it is asked about. */
const READ_BEFORE_END_MS = 10 * 60_000

/** One part of a device over a day: its recorded power, its counters, and what each says now. */
export interface DayPart {
  readonly powerField: string
  readonly counterFields: readonly string[]
  readonly read: (field: string) => DeviceHistoryQueryResult | undefined
  /** The live values, and when they were read; undefined = the device says nothing. */
  readonly now: Readonly<Record<string, number | null>> | undefined
  readonly readAt: number
}

/**
 * The kWh each counter of a part grew by over the day, with the rules of the energy summary: one
 * that stood for days grew by 0 when it still stands there now, and is unknown otherwise (D393).
 * `until` is the end of the day, or the present for today: an older slice says nothing about it.
 */
export function dayTotalsOf(
  { powerField, counterFields, read, now, readAt }: DayPart,
  window: EnergyDayWindow,
  until: number,
): ReadonlyMap<string, number | null> {
  const still =
    now === undefined || readAt < until - READ_BEFORE_END_MS
      ? null
      : stillCounters(
          {
            powerLast: lastReadingOf(read(powerField)),
            powerNowW: now[powerField] ?? null,
            counters: counterFields.map((key) => ({
              key,
              last: lastReadingOf(read(key)),
              lastMoveMs: lastMoveOf(read(key)),
              now: now[key] ?? null,
            })),
          },
          until,
        )
  return new Map(
    counterFields.map((key) => [
      key,
      counterDayTotal(read(key), window.from, still?.get(key) ?? null),
    ]),
  )
}

/** The day totals of an energy system, from its recorded counters and what it says now. */
export function energyDayTotals(
  read: (field: string) => DeviceHistoryQueryResult | undefined,
  live: EnergySystemStatus | undefined,
  window: EnergyDayWindow,
  until: number,
): EnergyDayTotals {
  const now = live === undefined ? undefined : energyReadingsNow(live)
  const readAt = live?.lastFetchedAt ?? 0
  const totals = new Map(
    ENERGY_PARTS.flatMap((part) => [...dayTotalsOf({ ...part, read, now, readAt }, window, until)]),
  )
  return {
    producedKwh: totals.get('solar.energyKwh') ?? null,
    heatPumpKwh: totals.get('heatPump.energyKwh') ?? null,
    importedKwh: totals.get('grid.importKwh') ?? null,
    exportedKwh: totals.get('grid.exportKwh') ?? null,
    chargedKwh: totals.get('storage.chargedKwh') ?? null,
    dischargedKwh: totals.get('storage.dischargedKwh') ?? null,
  }
}

/** The card's day facts of a past day, from its counters. Null when nothing was recorded at all. */
export function energyTodayOfDay(
  totals: EnergyDayTotals,
  hasHeatPump: boolean,
  hasStorage: boolean,
): EnergyToday | null {
  const balance = energyBalance(
    {
      producedKwh: totals.producedKwh,
      importedKwh: totals.importedKwh,
      exportedKwh: totals.exportedKwh,
      chargedKwh: totals.chargedKwh,
      dischargedKwh: totals.dischargedKwh,
      heatPumpKwh: totals.heatPumpKwh,
      hasStorage,
    },
    hasHeatPump,
  )
  const day: EnergyToday = {
    producedKwh: settle(totals.producedKwh),
    selfConsumptionPct: selfConsumptionPct(totals.producedKwh, totals.exportedKwh),
    importedKwh: settle(totals.importedKwh),
    exportedKwh: settle(totals.exportedKwh),
    netGridKwh: netGridKwh(totals.importedKwh, totals.exportedKwh),
    heatPumpKwh: settle(totals.heatPumpKwh),
    houseKwh: balance.consumptionKwh,
    householdKwh: balance.householdKwh,
    sources: balance.sources,
    selfSufficiencyPct: balance.selfSufficiencyPct,
    autonomyHours: null,
    chargedTodayKwh: settle(totals.chargedKwh),
    dischargedTodayKwh: settle(totals.dischargedKwh),
    socPct: null,
    healthPct: null,
    heatPumpShareNowPct: null,
  }
  return Object.values(day).some((v) => v !== null) ? day : null
}

/** Where the house's energy comes from or goes to, per span of the day. */
export type EnergyFlowSource = 'from-grid' | 'to-grid' | 'from-battery' | 'to-battery'

export interface EnergyFlowSpan {
  readonly source: EnergyFlowSource
  readonly from: number
  readonly to: number
}

/** The value of a held series at `t`: its last point at or before `t`, else null. */
function valueAt(points: readonly TimePoint[], t: number): number | null {
  let v: number | null = null
  for (const p of points) {
    if (p.t > t) break
    v = p.v
  }
  return v
}

/**
 * The flow-source spans of a window, from the signed grid power (+ import) and
 * the signed storage power (+ charging). A node below the still threshold, or
 * with no reading, contributes nothing: an unknown power draws no span.
 * Contiguous stretches of one source are merged; the spans of different sources
 * may overlap (the grid and the battery can run at the same time).
 */
export function energyFlowSpans(
  gridW: readonly TimePoint[],
  storageW: readonly TimePoint[],
  range: EnergyDayWindow,
): readonly EnergyFlowSpan[] {
  const times = [...new Set([...gridW, ...storageW].map((p) => p.t))]
    .filter((t) => t >= range.from && t < range.to)
    .sort((a, b) => a - b)
  const open = new Map<EnergyFlowSource, number>()
  const out: EnergyFlowSpan[] = []
  const close = (source: EnergyFlowSource, to: number): void => {
    const from = open.get(source)
    if (from === undefined) return
    open.delete(source)
    if (to > from) out.push({ source, from, to })
  }
  for (const t of [...times, range.to]) {
    const grid = valueAt(gridW, t)
    const storage = valueAt(storageW, t)
    const active = new Set<EnergyFlowSource>()
    if (t < range.to) {
      if (grid !== null && grid >= ENERGY_STILL_BELOW_W) active.add('from-grid')
      if (grid !== null && grid <= -ENERGY_STILL_BELOW_W) active.add('to-grid')
      if (storage !== null && storage >= ENERGY_STILL_BELOW_W) active.add('to-battery')
      if (storage !== null && storage <= -ENERGY_STILL_BELOW_W) active.add('from-battery')
    }
    for (const source of [...open.keys()]) if (!active.has(source)) close(source, t)
    for (const source of active) if (!open.has(source)) open.set(source, t)
  }
  return out
}
