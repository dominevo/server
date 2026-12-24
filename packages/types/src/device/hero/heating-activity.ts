/**
 * What a water heater and a heat pump are doing right now (planning#1422). Pure, and the ONE rule:
 * the device card, the hero, the list row and the tile all read it, so none of them colours a
 * device that is only on as one that heats. A missing reading never counts as heating (D393).
 */
import type { HeatPumpCircuit, HeatPumpStatus } from '../../capabilities/heat-pump-status.cap.js'
import type { WaterHeaterStatus } from '../../capabilities/water-heater.cap.js'

export type WaterHeaterActivity = 'heat' | 'idle' | 'away' | 'off'
/** `running`: it works, and whether it heats or cools is not known. */
export type HeatPumpActivity = 'heat' | 'dhw' | 'cool' | 'running' | 'idle'

/** The mode that switches a water heater off (the cap's power convention). */
export const WATER_HEATER_OFF_MODE = 'off'

/** The values of a heat/cool setting that say the circuit only heats. */
const HEAT_ONLY_MODES: ReadonlySet<string> = new Set(['heat', 'heating'])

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

/** The circuit the gateway says is working now; solar is not the pump's work. */
export function heatPumpActiveCircuitOf(status: HeatPumpStatus): HeatPumpCircuit | undefined {
  return status.circuits.find((c) => c.active === true && c.kind !== 'solar')
}

/**
 * Whether a `heating` circuit is only known not to be fixed to heating: it has a heat/cool setting
 * whose value is automatic (`heatCool`) or was not read. A circuit with NO such setting counts as
 * heating: the slice cannot tell a pump that only heats from a setting the gateway did not answer.
 */
function mayHeatOrCool(circuit: HeatPumpCircuit): boolean {
  return (
    circuit.kind === 'heating' &&
    circuit.heatCoolMode !== null &&
    !HEAT_ONLY_MODES.has(circuit.heatCoolMode.value ?? '')
  )
}

/**
 * What a pump that runs is doing when no circuit is known to be active: hot water when the gateway
 * asks for it, else what its circuits (those not known to rest) leave possible. Heating and cooling
 * both possible, or no circuit to go by, is `running`: never a guess (D393).
 */
function runningActivityOf(status: HeatPumpStatus): HeatPumpActivity {
  if (status.heatDemand === 'dhw') return 'dhw'
  const circuits = status.circuits.filter((c) => c.active !== false)
  const heats = circuits.some((c) => c.kind === 'heating')
  const cools = circuits.some((c) => c.kind === 'cooling')
  if (circuits.some(mayHeatOrCool) || (heats && cools)) return 'running'
  if (heats) return 'heat'
  if (cools) return 'cool'
  return circuits.some((c) => c.kind === 'dhw') ? 'dhw' : 'running'
}

/**
 * What the pump is doing: idle when it is not running (or nothing says so and no circuit is
 * active), otherwise the kind of the active circuit, or what a running pump's circuits allow
 * ({@link runningActivityOf}). The cap reports no defrost, so none is invented.
 */
export function heatPumpActivityOf(status: HeatPumpStatus): HeatPumpActivity {
  const running = heatPumpRunningOf(status)
  const active = heatPumpActiveCircuitOf(status)
  if (running === false || (running === null && active === undefined)) return 'idle'
  if (active === undefined) return runningActivityOf(status)
  if (active.kind === 'dhw') return 'dhw'
  return active.kind === 'cooling' ? 'cool' : 'heat'
}
