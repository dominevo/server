import type { Sensor } from '@apocaliss92/nodewitt'
import {
  BaseDevice,
  type DeviceContext,
  type DeviceFeature,
  errMsg,
  humiditySensorCapability,
  ingestReading,
  type InferNativeProvider,
  numericSensorCapability,
  quantityFromUnit,
  type ReadingQuantity,
  pressureSensorCapability,
  temperatureSensorCapability,
  type HumiditySensorStatus,
  type NumericSensorStatus,
  type PressureSensorStatus,
  type TemperatureSensorStatus,
} from '@dominevo/types'
import { z } from 'zod'
import { EcowittBattery } from '../ecowitt-battery.js'
import { ecowittFacades } from '../ecowitt-gateway.js'
import {
  capForQuantity,
  readingQuantityFor,
  type EcowittSensorCap,
  valueFieldForCap,
} from '../ecowitt-mapping.js'
import { isMainStationHardware } from '../station-live.js'

/**
 * Persisted config every Ecowitt sensor child carries. `sensorId` resolves the
 * live reading from the gateway's client; `gatewayId` selects the gateway (its
 * gateway key); `quantity` is the Ecowitt physical quantity that drives the cap
 * selection; `system`/`integrationId` are provenance.
 */
export const ecowittSensorSchema = z.object({
  sensorId: z.string().min(1).describe('Ecowitt sensor stable id'),
  gatewayId: z.string().min(1).describe('Gateway key of the owning integration'),
  quantity: z.string().min(1).describe('Ecowitt physical quantity'),
  system: z.literal('ecowitt').optional(),
  integrationId: z.string().optional(),
})

export type EcowittSensorConfig = z.infer<typeof ecowittSensorSchema>

const SUPPORTED_CAPS: ReadonlySet<EcowittSensorCap> = new Set([
  'temperature-sensor',
  'humidity-sensor',
  'pressure-sensor',
  'numeric-sensor',
])

/**
 * One Ecowitt sensor as a Dominevo `Sensor`-type accessory child. Registers ONE
 * typed sensor cap (chosen from the sensor's quantity) and — when the sensor
 * reports a battery — an additional `battery` cap. The slice is fed from the
 * live facade reading on each `sensorChanged` push (and seeded on activate).
 *
 * The `battery` cap (`EcowittBattery`) follows the hardware: a sensor registers its own,
 * except one read from the weather station's main hardware, whose battery is the station's.
 */
export class EcowittSensorDevice extends BaseDevice<typeof ecowittSensorSchema> {
  readonly features: readonly DeviceFeature[] = []

  private readonly sensorId: string
  private readonly gatewayId: string
  private readonly capName: EcowittSensorCap
  private readonly valueKey: string
  private readonly ecowittQuantity: string
  private readonly battery: EcowittBattery

  private snapshotUnsub: (() => void) | null = null

  constructor(ctx: DeviceContext) {
    const persisted = ecowittSensorSchema.parse(ctx.persistedConfig ?? {})
    super(ctx, ecowittSensorSchema, { type: ctx.deviceMeta.type })
    this.battery = new EcowittBattery(ctx, this.runtimeState)
    this.sensorId = persisted.sensorId
    this.gatewayId = persisted.gatewayId
    const cap = capForQuantity(persisted.quantity)
    this.capName = SUPPORTED_CAPS.has(cap) ? cap : 'numeric-sensor'
    this.valueKey = valueFieldForCap(this.capName)
    this.ecowittQuantity = String(persisted.quantity)
    this.online = true
    const named = readingQuantityFor(persisted.quantity)
    void this.updateSourceInfo({
      id: this.sensorId,
      system: 'ecowitt',
      ...(this.capName === 'numeric-sensor' && named !== null ? { quantity: named } : {}),
    })
  }

  private resolveSensor(): Sensor | null {
    return ecowittFacades.getSensor(this.gatewayId, this.sensorId)
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    // Register the cap(s) + seed cold-start, THEN attach the live listener and
    // replay the current value (mirrors the HA / Dreame ordering: registerNativeCap
    // first so the slice schema is installed before any setCapState).
    this.registerSensorCap()
    this.attachSnapshotListener()
    this.recomputeSlice()
  }

  override async removeDevice(): Promise<void> {
    if (this.snapshotUnsub) {
      try {
        this.snapshotUnsub()
      } catch {
        // best-effort
      }
      this.snapshotUnsub = null
    }
  }

  /** Subscribe to per-gateway snapshot ticks (recompute this sensor's slice).
   *  Uses the resolver's shared fan-out bus rather than the facade EventEmitter
   *  directly, so N sensors on one gateway never trip Node's MaxListeners cap.
   *  Works even before the facade exists — `recomputeSlice` no-ops on a missing
   *  sensor and replays once the gateway pumps the first snapshot. */
  private attachSnapshotListener(): void {
    const onSnapshot = (): void => {
      try {
        this.recomputeSlice()
      } catch (err) {
        this.ctx.logger.warn('ecowitt sensor: snapshot handler error', {
          meta: { sensorId: this.sensorId, error: errMsg(err) },
        })
      }
    }
    this.snapshotUnsub = ecowittFacades.onSnapshot(this.gatewayId, onSnapshot)
  }

  /** Recompute + write this sensor's typed cap slice (+ battery) from the live reading. */
  private recomputeSlice(): void {
    const sensor = this.resolveSensor()
    if (sensor === null) return
    const lastFetchedAt = sensor.lastUpdated || Date.now()
    const stored = this.toBase(sensor.value, sensor.unit)
    const slice: Record<string, unknown> = {
      [this.valueKey]: stored === null ? null : clampForCap(this.capName, stored),
      lastFetchedAt,
    }
    this.runtimeState.setCapState(this.capName, slice)

    if (isMainStationHardware(sensor, ecowittFacades.getSensors(this.gatewayId))) {
      this.battery.retract()
    } else {
      this.battery.publish(sensor)
    }
  }

  private registerSensorCap(): void {
    switch (this.capName) {
      case 'temperature-sensor': {
        const COLD: TemperatureSensorStatus = { temperature: null, lastFetchedAt: 0 }
        const provider: InferNativeProvider<typeof temperatureSensorCapability> = {
          getStatus: async () => this.readSlice(COLD),
        }
        this.ctx.registerNativeCap(temperatureSensorCapability, provider)
        this.runtimeState.setCapState(this.capName, COLD)
        return
      }
      case 'humidity-sensor': {
        const COLD: HumiditySensorStatus = { humidity: null, lastFetchedAt: 0 }
        const provider: InferNativeProvider<typeof humiditySensorCapability> = {
          getStatus: async () => this.readSlice(COLD),
        }
        this.ctx.registerNativeCap(humiditySensorCapability, provider)
        this.runtimeState.setCapState(this.capName, COLD)
        return
      }
      case 'pressure-sensor': {
        const COLD: PressureSensorStatus = { pressure: null, lastFetchedAt: 0 }
        const provider: InferNativeProvider<typeof pressureSensorCapability> = {
          getStatus: async () => this.readSlice(COLD),
        }
        this.ctx.registerNativeCap(pressureSensorCapability, provider)
        this.runtimeState.setCapState(this.capName, COLD)
        return
      }
      case 'numeric-sensor': {
        const COLD: NumericSensorStatus = { value: null, lastFetchedAt: 0 }
        const provider: InferNativeProvider<typeof numericSensorCapability> = {
          getStatus: async () => this.readSlice(COLD),
        }
        this.ctx.registerNativeCap(numericSensorCapability, provider)
        this.runtimeState.setCapState(this.capName, COLD)
        return
      }
    }
  }

  private readSlice<T extends Record<string, unknown>>(fallback: T): T {
    return this.runtimeState.getCapState<T>(this.capName) ?? fallback
  }

  /** Station number → the quantity's base. An unknown unit publishes null. */
  private toBase(value: number, unit: string): number | null {
    const named = readingQuantityFor(this.ecowittQuantity)
    const fromUnit = unit.length === 0 ? undefined : quantityFromUnit(unit)
    const quantity: ReadingQuantity | null =
      named ?? (unit.length === 0 ? 'none' : (fromUnit ?? null))
    if (quantity === null || quantity === 'device') {
      this.ctx.logger.warn('numeric reading refused', {
        tags: { deviceId: this.id },
        meta: { quantity: 'device', unit, reason: 'unknown-unit' },
      })
      return null
    }
    const result = ingestReading({
      value,
      rawUnit: unit.length > 0 ? unit : undefined,
      quantity,
    })
    if (!result.ok) {
      this.ctx.logger.warn('numeric reading refused', {
        tags: { deviceId: this.id },
        meta: { quantity, unit, reason: result.reason },
      })
      return null
    }
    if (this.capName === 'numeric-sensor' && this.sourceInfo.quantity !== quantity) {
      void this.updateSourceInfo({ quantity })
    }
    return result.value
  }
}

/** Clamp a raw SI value to the cap's slice constraints (humidity is bounded). */
function clampForCap(cap: EcowittSensorCap, value: number): number {
  if (!Number.isFinite(value)) return 0
  if (cap === 'humidity-sensor') return Math.max(0, Math.min(100, value))
  return value
}
