import type { Sensor } from '@apocaliss92/nodewitt'
import {
  type BatteryStatus,
  batteryCapability,
  type DeviceContext,
  type IDeviceRuntimeState,
  type InferNativeProvider,
} from '@dominevo/types'
import { batteryModeForUnit } from './ecowitt-mapping.js'

/** A battery the hardware has but never reported a value for: unknown, never 0. */
const UNKNOWN_BATTERY: BatteryStatus = {
  level: null,
  voltage: null,
  charging: 'unknown',
  sleeping: false,
  lastUpdated: 0,
}

/**
 * The battery a sensor's hardware reports, or null when this sensor carries no value. A percent
 * fills `level`. A voltage fills `voltage` and leaves `level` null: it has no honest percentage.
 */
export function batteryStatusOf(sensor: Sensor): BatteryStatus | null {
  const mode = batteryModeForUnit(sensor.batteryUnit)
  const value = sensor.battery
  if (mode === 'none' || typeof value !== 'number' || !Number.isFinite(value)) return null
  const reading =
    mode === 'percent'
      ? { level: Math.max(0, Math.min(100, value)) }
      : { level: null, voltage: value }
  return {
    ...reading,
    charging: 'none',
    sleeping: false,
    lastUpdated: sensor.lastUpdated || Date.now(),
  }
}

/**
 * The `battery` cap of one device, fed from the hardware that device stands for. The cap is
 * registered by the first reading that names a battery, so a mains-powered device never gets one.
 */
export class EcowittBattery {
  readonly #ctx: DeviceContext
  readonly #state: IDeviceRuntimeState
  #registered = false
  #retracted = false

  constructor(ctx: DeviceContext, state: IDeviceRuntimeState) {
    this.#ctx = ctx
    this.#state = state
  }

  publish(sensor: Sensor): void {
    if (batteryModeForUnit(sensor.batteryUnit) === 'none') return
    const status = batteryStatusOf(sensor)
    if (!this.#registered) {
      const provider: InferNativeProvider<typeof batteryCapability> = {
        getStatus: async () => this.#state.getCapState<BatteryStatus>('battery') ?? UNKNOWN_BATTERY,
      }
      this.#ctx.registerNativeCap(batteryCapability, provider)
      this.#registered = true
      if (status === null) this.#state.setCapState('battery', UNKNOWN_BATTERY)
    }
    if (status !== null) this.#state.setCapState('battery', status)
  }

  /**
   * Another device carries this hardware's battery: take back the binding an earlier version of
   * the addon may have left on the hub. Once per activation.
   */
  retract(): void {
    if (this.#retracted) return
    this.#retracted = true
    this.#registered = false
    this.#ctx.unregisterNativeCap?.('battery')
  }
}
