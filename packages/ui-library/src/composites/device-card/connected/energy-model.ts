/**
 * `energy-system` → the energy card. Pure: the connected card reads the slice,
 * these turn it into the scene's node powers and today's totals. The storage
 * is read from the model's `storage` part, never from the `battery` cap (#522).
 */
import {
  balanceConsumptionKwh,
  type CapLinksRead,
  type EnergyBalanceInput,
  energyBalance,
  type EnergySystemStatus,
  type HeatPumpEnergy,
  type HeatPumpPower,
  heatPumpInstantCop,
  heatPumpPeriodCop,
  netGridKwh,
  selfConsumptionPct,
  selfSufficiencyPct,
  settleKwh as settle,
} from '@dominevo/types'
import type { EnergyFlows, EnergyToday } from '../scenes/energy/model'

/** Derived daily facts. Null is a missing input, not a stand-in for zero. */
export interface EnergyDailyFacts {
  readonly selfSufficiencyPct: number | null
  readonly producedKwh: number | null
  readonly houseKwh: number | null
  readonly importedKwh: number | null
  readonly exportedKwh: number | null
  readonly netGridKwh: number | null
  readonly autonomyHours: number | null
  readonly chargedTodayKwh: number | null
  readonly dischargedTodayKwh: number | null
  readonly socPct: number | null
  readonly healthPct: number | null
  readonly heatPumpShareNowPct: number | null
}

/**
 * Node powers signed against the bus (+ into it): the cap's grid is already
 * + import; its storage is + charging, which takes power OUT of the bus, so the
 * scene's battery is its negation. A part the system lacks draws no node.
 */
export function energyFlowsOf(status: EnergySystemStatus): EnergyFlows {
  const storageW = status.storage?.powerW ?? null
  return {
    solarW: status.solar?.powerW ?? null,
    gridW: status.grid?.powerW ?? null,
    // A grid that exists but has not answered its power keeps its node (as unknown, D393).
    gridPowerUnknown: status.grid !== null && status.grid.powerW === null,
    batteryW: storageW === null ? null : -storageW,
    batteryPct: status.storage?.stateOfChargePct ?? null,
    houseW: status.house?.powerW ?? null,
    heatPumpW: status.heatPump?.powerW ?? null,
  }
}

/**
 * House consumption today, kWh. The slice's own day total when the system
 * reported one; otherwise produced + imported − exported, and only when all
 * three of those are known. A missing input stays null, never 0 (D393).
 */
function reportedConsumptionTodayKwh(status: EnergySystemStatus): number | null {
  const house = status.house?.todayKwh ?? null
  if (status.heatPump === null) return house
  // The house excludes the heat pump: both day totals are needed to sum them.
  const pump = status.heatPump.todayKwh
  return house === null || pump === null ? null : house + pump
}

function houseConsumptionTodayKwh(status: EnergySystemStatus): number | null {
  const reported = reportedConsumptionTodayKwh(status)
  if (reported !== null) return reported
  return balanceConsumptionKwh(todayBalanceInput(status))
}

function todayBalanceInput(status: EnergySystemStatus): EnergyBalanceInput {
  return {
    producedKwh: status.solar?.todayKwh ?? null,
    importedKwh: status.grid?.importTodayKwh ?? null,
    exportedKwh: status.grid?.exportTodayKwh ?? null,
    chargedKwh: status.storage?.chargedTodayKwh ?? null,
    dischargedKwh: status.storage?.dischargedTodayKwh ?? null,
    heatPumpKwh: status.heatPump?.todayKwh ?? null,
    hasStorage: status.storage !== null,
  }
}

/**
 * Everything the installation consumes right now: the house (which excludes the heat
 * pump) plus the heat pump. Null when a part that exists has no reading (D393).
 */
function totalConsumptionW(status: EnergySystemStatus): number | null {
  const houseW = status.house?.powerW ?? null
  if (status.heatPump === null) return houseW
  const pumpW = status.heatPump.powerW
  if (pumpW === null) return null
  if (status.house === null) return pumpW
  return houseW === null ? null : houseW + pumpW
}

/** Stored kWh ÷ current total load (kW). Hidden when the load is ≤ 0 or unknown. */
function autonomyHours(status: EnergySystemStatus): number | null {
  const stored = status.storage?.storedKwh ?? null
  const houseW = totalConsumptionW(status)
  if (stored === null || houseW === null || houseW <= 0) return null
  return stored / (houseW / 1000)
}

/** Heat pump's share of the total consumption (house + heat pump) right now, 0..100. */
function heatPumpShareNowPct(status: EnergySystemStatus): number | null {
  const heatPumpW = status.heatPump?.powerW ?? null
  const totalW = totalConsumptionW(status)
  if (heatPumpW === null || totalW === null || totalW <= 0) return null
  return Math.max(0, Math.min(100, (heatPumpW / totalW) * 100))
}

/** The daily facts of one energy-system slice. Pure; a missing input is null. */
export function energyDailyFacts(status: EnergySystemStatus): EnergyDailyFacts {
  const house = houseConsumptionTodayKwh(status)
  return {
    selfSufficiencyPct: selfSufficiencyPct(house, status.grid?.importTodayKwh ?? null),
    producedKwh: settle(status.solar?.todayKwh ?? null),
    houseKwh: settle(house),
    importedKwh: settle(status.grid?.importTodayKwh ?? null),
    exportedKwh: settle(status.grid?.exportTodayKwh ?? null),
    netGridKwh: netGridKwh(
      status.grid?.importTodayKwh ?? null,
      status.grid?.exportTodayKwh ?? null,
    ),
    autonomyHours: autonomyHours(status),
    chargedTodayKwh: settle(status.storage?.chargedTodayKwh ?? null),
    dischargedTodayKwh: settle(status.storage?.dischargedTodayKwh ?? null),
    socPct: status.storage?.stateOfChargePct ?? null,
    healthPct: status.storage?.healthPct ?? null,
    heatPumpShareNowPct: heatPumpShareNowPct(status),
  }
}

/** Today's totals, as the system reports them; null when the system reports none of them. */
export function energyTodayOf(status: EnergySystemStatus): EnergyToday | null {
  const facts = energyDailyFacts(status)
  const balance = energyBalance(todayBalanceInput(status), status.heatPump !== null)
  const today: EnergyToday = {
    producedKwh: facts.producedKwh,
    selfConsumptionPct: selfConsumptionPct(
      status.solar?.todayKwh ?? null,
      status.grid?.exportTodayKwh ?? null,
    ),
    importedKwh: facts.importedKwh,
    exportedKwh: facts.exportedKwh,
    netGridKwh: facts.netGridKwh,
    heatPumpKwh: settle(status.heatPump?.todayKwh ?? null),
    houseKwh: facts.houseKwh,
    householdKwh: settle(status.house?.todayKwh ?? null) ?? balance.householdKwh,
    sources: balance.sources,
    selfSufficiencyPct: facts.selfSufficiencyPct,
    autonomyHours: facts.autonomyHours,
    chargedTodayKwh: facts.chargedTodayKwh,
    dischargedTodayKwh: facts.dischargedTodayKwh,
    socPct: facts.socPct,
    healthPct: facts.healthPct,
    heatPumpShareNowPct: facts.heatPumpShareNowPct,
  }
  return Object.values(today).some((v) => v !== null) ? today : null
}

/** The energy-system link the heat pump fills (`energy-system.cap.ts`, `customize.links`). */
export const ENERGY_HEAT_PUMP_LINK = {
  cap: 'energy-system',
  linkId: 'heat-pump',
} as const

/**
 * `pending` until the read answered with a loaded engine; `none` when no link holds (or the read was
 * refused: the system's own branch then stands); `linked` with the source device.
 */
export type HeatPumpLink =
  | { readonly status: 'pending' }
  | { readonly status: 'none' }
  | { readonly status: 'linked'; readonly sourceDeviceId: number }

/** The heat pump link in what `core-blocks.getCapLinks` answered; `undefined` = it did not. */
export function heatPumpLinkOf(read: CapLinksRead | undefined): HeatPumpLink {
  if (read === undefined) return { status: 'none' }
  // The engine not loaded yet is unknown, not absent (D315): stay pending.
  if (read.status === 'not-loaded') return { status: 'pending' }
  const link = read.links.find(
    (row) => row.cap === ENERGY_HEAT_PUMP_LINK.cap && row.linkId === ENERGY_HEAT_PUMP_LINK.linkId,
  )
  return link?.state === 'linked' && link.source.deviceId !== null
    ? { status: 'linked', sourceDeviceId: link.source.deviceId }
    : { status: 'none' }
}

/** What the linked heat pump device (D1076) reads, for one day; every field null while unknown. */
export interface LinkedHeatPump {
  /** Electrical power now, W: the heat pump node of the bus. */
  readonly powerW: number | null
  readonly lifetimeKwh: number | null
  readonly copNow: number | null
  /** Electrical energy of the day, kWh (a difference of the lifetime meter). */
  readonly dayKwh: number | null
  readonly dayCop: number | null
}

/** The parts of the `heat-pump-status` slice the card reads. */
export interface LinkedHeatPumpStatus {
  readonly power: HeatPumpPower
  readonly energy: HeatPumpEnergy
}

/** The day's counter totals of the linked heat pump device, kWh; null = not read. */
export interface LinkedHeatPumpDay {
  readonly thermalKwh: number | null
  readonly electricalKwh: number | null
}

/**
 * The linked heat pump's `heat-pump-status` slice and the day's counters as the
 * card reads them. A slice that has not answered leaves everything null: the
 * system's own heat pump branch is never mixed in (D224).
 */
export function linkedHeatPumpOf(
  status: LinkedHeatPumpStatus | undefined,
  day: LinkedHeatPumpDay,
): LinkedHeatPump {
  return {
    powerW: status?.power.electricalW ?? null,
    lifetimeKwh: status?.energy.electricalKwh ?? null,
    copNow: status === undefined ? null : heatPumpInstantCop(status.power),
    dayKwh: day.electricalKwh,
    dayCop: heatPumpPeriodCop(day.thermalKwh, day.electricalKwh),
  }
}

/** The system's slice with its heat pump branch served by the linked device instead. */
export function withLinkedHeatPump(
  status: EnergySystemStatus,
  linked: LinkedHeatPump,
): EnergySystemStatus {
  return {
    ...status,
    heatPump: {
      powerW: linked.powerW,
      energyKwh: linked.lifetimeKwh,
      todayKwh: linked.dayKwh,
    },
  }
}

/** Today's facts with the heat pump's COP from the linked device; the COP of "now" is today's only. */
export function withHeatPumpCop(
  today: EnergyToday | null,
  linked: LinkedHeatPump,
  isToday: boolean,
): EnergyToday | null {
  return today === null
    ? null
    : {
        ...today,
        heatPumpCop: linked.dayCop,
        heatPumpCopNow: isToday ? linked.copNow : null,
      }
}
