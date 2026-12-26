/**
 * An energy system recorded by the REAL history: every reading goes through the capture filter,
 * the SQLite store and the rollups, so a row has the `min` and `max` a live hub gives it.
 */
import { DeviceType, type EnergySystemStatus } from '@dominevo/types'
import {
  type Harness,
  makeHarness,
} from '../../../../../system/src/builtins/device-history/__tests__/support/harness.js'
import { emitState } from '../../../../../system/src/builtins/device-history/__tests__/support/read-helpers.js'
import { DEFAULT_RETENTION } from '../../../../../system/src/builtins/device-history/retention/retention.js'
import { DEVICE_REPORT_MAX_POINTS, type DeviceReportHistoryPort } from '../device-report-read.js'

export const MINUTE = 60_000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
export const DEVICE = 42

/** What a part leaves out while it works: its watts, or its meter with them. */
export type Unheard = 'power' | 'all'

/** Watts of each part at a moment; null = the part is dead, and its meter stands. */
export interface Flow {
  readonly sun: number | null
  readonly house: number | null
  /** Absent = the system meters no heat pump. */
  readonly pump?: number | null
  /** Absent = no battery. + charging, - discharging. */
  readonly battery?: number | null
  /** The parts that work, and whose lifetime counter grows, while the system says less of them. */
  readonly unheard?: { readonly sun?: Unheard; readonly pump?: Unheard }
}

const kwh = (watts: number, ms: number): number => (watts * ms) / 3_600_000_000
/** Meters show two decimals. */
const shown = (value: number): number => Math.round(value * 100) / 100

export interface World {
  readonly port: DeviceReportHistoryPort
  /** Poll the system every `everyMs` from `from` to `to` (exclusive), and record what it says. */
  run(from: number, to: number, flow: (t: number) => Flow, everyMs?: number): Promise<void>
  /** What the system says at its last poll. */
  live(): EnergySystemStatus
  close(): Promise<void>
}

export async function openWorld(start: number): Promise<World> {
  const h: Harness = await makeHarness({
    start,
    devices: { [DEVICE]: DeviceType.EnergySystem },
  })
  let meters = { sun: 500, in: 900, out: 300, house: 1000, pump: 200, charged: 80, discharged: 70 }
  let last: EnergySystemStatus | null = null
  const statusOf = (flow: Flow, t: number): EnergySystemStatus => {
    const { sun, house, pump, battery, unheard } = flow
    const grid = (house ?? 0) + (pump ?? 0) + (battery ?? 0) - (sun ?? 0)
    const consumer = (powerW: number | null, energy: number, missing?: Unheard) => ({
      powerW: missing === undefined ? powerW : null,
      energyKwh: powerW === null || missing === 'all' ? null : shown(energy),
      todayKwh: null,
    })
    return {
      solar: consumer(sun, meters.sun, unheard?.sun),
      grid: {
        powerW: grid,
        importKwh: shown(meters.in),
        exportKwh: shown(meters.out),
        importTodayKwh: null,
        exportTodayKwh: null,
      },
      house: consumer(house, meters.house),
      heatPump: pump === undefined ? null : consumer(pump, meters.pump, unheard?.pump),
      storage:
        battery === undefined
          ? null
          : {
              stateOfChargePct: 20,
              storedKwh: 2,
              capacityKwh: 10,
              powerW: battery,
              chargedKwh: battery === null ? null : shown(meters.charged),
              dischargedKwh: battery === null ? null : shown(meters.discharged),
              chargedTodayKwh: null,
              dischargedTodayKwh: null,
              healthPct: null,
            },
      lastFetchedAt: t,
    }
  }
  return {
    port: {
      listSeries: (deviceId) => h.runtime.query.listSeries({ kind: 'device', deviceId }),
      query: ({ deviceId, ...asked }) =>
        h.runtime.query.query({
          ...asked,
          subject: { kind: 'device', deviceId },
          scope: '',
          maxPoints: DEVICE_REPORT_MAX_POINTS,
        }),
    },
    run: async (from, to, flow, everyMs = MINUTE) => {
      let polls = 0
      for (let t = from; t < to; t += everyMs) {
        h.setNow(t)
        const now = flow(t)
        const { sun, house, pump, battery } = now
        const grid = (house ?? 0) + (pump ?? 0) + (battery ?? 0) - (sun ?? 0)
        meters = {
          sun: meters.sun + kwh(sun ?? 0, everyMs),
          in: meters.in + kwh(Math.max(0, grid), everyMs),
          out: meters.out + kwh(Math.max(0, -grid), everyMs),
          house: meters.house + kwh(house ?? 0, everyMs),
          pump: meters.pump + kwh(pump ?? 0, everyMs),
          charged: meters.charged + kwh(Math.max(0, battery ?? 0), everyMs),
          discharged: meters.discharged + kwh(Math.max(0, -(battery ?? 0)), everyMs),
        }
        last = statusOf(now, t)
        emitState(h, DEVICE, 'energy-system', { ...last })
        polls += 1
        if (polls % 60 === 0) await h.settle()
      }
      h.setNow(to)
      await h.settle()
      await h.runtime.retentionJob.run(DEFAULT_RETENTION, to)
    },
    live: () => {
      if (last === null) throw new Error('nothing was polled')
      return last
    },
    close: () => h.close(),
  }
}
