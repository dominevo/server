/**
 * What a water heater and a heat pump are doing right now (planning#1422). Pure, and the ONE rule:
 * the device card, the hero, the list row and the tile all read it, so none of them colours a
 * device that is only on as one that heats. A missing reading never counts as heating (D393).
 */
import type { HeatPumpStatus } from '../../capabilities/heat-pump-status.cap.js'
import type { WaterHeaterStatus } from '../../capabilities/water-heater.cap.js'

export type WaterHeaterActivity = 'heat' | 'idle' | 'away' | 'off'
export type HeatPumpActivity = 'heat' | 'dhw' | 'cool' | 'idle'

/** The mode that switches a water heater off (the cap's power convention). */
export const WATER_HEATER_OFF_MODE = 'off'

/**
 * Off when its mode is off (or unknown), away when away is on, heating while the water is known to
 * be under the target, otherwise at temperature.
 */
export function waterHeaterActivityOf(status: WaterHeaterStatus): WaterHeaterActivity {
  if (status.operationMode === null || status.operationMode === WATER_HEATER_OFF_MODE) return 'off'
  if (status.away === true) return 'away'
  const { currentTemp, targetTemp } = status
  if (currentTemp !== null && targetTemp !== null && currentTemp < targetTemp) return 'heat'
  return 'idle'
}

/** What decides the tone of a water heater that is on: `heat` while it heats, nothing otherwise. */
export function waterHeaterHeatOf(status: WaterHeaterStatus): 'heat' | undefined {
  return waterHeaterActivityOf(status) === 'heat' ? 'heat' : undefined
}

/**
 * Whether the pump runs: the compressor status the gateway reports, else the modulation, else the
 * electrical draw; `null` when none of them is known.
 */
export function heatPumpRunningOf(status: HeatPumpStatus): boolean | null {
  const { compressorPct, electricalW } = status.power
  const drawn = compressorPct ?? electricalW
  return status.compressorRunning ?? (drawn === null ? null : drawn > 0)
}

/**
 * What the pump is doing: idle when it is not running (or nothing says so and no circuit is
 * active), otherwise the kind of the active circuit. The cap reports no defrost, so none is invented.
 */
export function heatPumpActivityOf(status: HeatPumpStatus): HeatPumpActivity {
  const running = heatPumpRunningOf(status)
  const active = status.circuits.find((c) => c.active === true)
  if (running === false || (running === null && active === undefined)) return 'idle'
  if (active?.kind === 'dhw') return 'dhw'
  if (active?.kind === 'cooling') return 'cool'
  return 'heat'
}
