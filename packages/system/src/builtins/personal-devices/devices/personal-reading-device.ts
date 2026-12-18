import {
  type AmbientLightSensorStatus,
  BaseDevice,
  type DeviceContext,
  type DeviceFeature,
  type EnumSensorStatus,
  type InferNativeProvider,
  type NumericSensorStatus,
  type PressureSensorStatus,
  ambientLightSensorCapability,
  enumSensorCapability,
  numericSensorCapability,
  pressureSensorCapability,
} from '@dominevo/types'
import { type PersonalReadingKind, personalReadingSchema } from '../config.js'
import { type PersonalReadingSink, personalDeviceRegistry } from '../personal-device-registry.js'

const ENUM_CAP = enumSensorCapability.name
const NUMERIC_CAP = numericSensorCapability.name
const PRESSURE_CAP = pressureSensorCapability.name
const LIGHT_CAP = ambientLightSensorCapability.name

/**
 * One optional reading of a personal device (app state, steps, free storage, pressure, ambient
 * light) as a read-only sensor child. Created on the first report that carries it. The parent
 * pushes each value in through the registry; nothing here polls, and a reading the app does not
 * send again keeps its last value with its own `lastFetchedAt`.
 */
export class PersonalReadingDevice
  extends BaseDevice<typeof personalReadingSchema>
  implements PersonalReadingSink
{
  readonly features: readonly DeviceFeature[] = []

  private readonly reading: PersonalReadingKind
  private readonly parentId: number | null

  constructor(ctx: DeviceContext) {
    const cfg = personalReadingSchema.parse(ctx.persistedConfig ?? {})
    super(ctx, personalReadingSchema, { type: ctx.deviceMeta.type })
    this.reading = cfg.reading
    this.parentId = ctx.parentDeviceId ?? null
    void this.updateSourceInfo({
      id: `${this.parentId ?? 'orphan'}:${this.reading}`,
      system: 'personal-device',
      ...quantityOf(this.reading),
    })
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    this.registerCap()
    if (this.parentId !== null) {
      personalDeviceRegistry.addReading(this.parentId, this.reading, this)
    }
  }

  override async removeDevice(): Promise<void> {
    if (this.parentId !== null) {
      personalDeviceRegistry.removeReading(this.parentId, this.reading, this)
    }
    await super.removeDevice()
  }

  /** Write one reported value into this reading's slice. A value of the wrong shape is not written. */
  write(value: string | number, now: number): void {
    switch (this.reading) {
      case 'appState':
        if (typeof value === 'string') {
          this.runtimeState.setCapState(ENUM_CAP, { value, lastFetchedAt: now })
        }
        return
      case 'steps':
      case 'freeStorage':
        if (typeof value === 'number') {
          this.runtimeState.setCapState(NUMERIC_CAP, { value, lastFetchedAt: now })
        }
        return
      case 'pressure':
        if (typeof value === 'number') {
          this.runtimeState.setCapState(PRESSURE_CAP, { pressure: value, lastFetchedAt: now })
        }
        return
      case 'ambientLight':
        if (typeof value === 'number') {
          this.runtimeState.setCapState(LIGHT_CAP, { illuminance: value, lastFetchedAt: now })
        }
        return
    }
  }

  private registerCap(): void {
    switch (this.reading) {
      case 'appState': {
        const provider: InferNativeProvider<typeof enumSensorCapability> = {
          getStatus: async () =>
            this.runtimeState.getCapState<EnumSensorStatus>(ENUM_CAP) ?? {
              value: '',
              lastFetchedAt: 0,
            },
        }
        this.ctx.registerNativeCap(enumSensorCapability, provider)
        return
      }
      case 'steps':
      case 'freeStorage': {
        const provider: InferNativeProvider<typeof numericSensorCapability> = {
          getStatus: async () =>
            this.runtimeState.getCapState<NumericSensorStatus>(NUMERIC_CAP) ?? {
              value: null,
              lastFetchedAt: 0,
            },
        }
        this.ctx.registerNativeCap(numericSensorCapability, provider)
        return
      }
      case 'pressure': {
        const provider: InferNativeProvider<typeof pressureSensorCapability> = {
          getStatus: async () =>
            this.runtimeState.getCapState<PressureSensorStatus>(PRESSURE_CAP) ?? {
              pressure: null,
              lastFetchedAt: 0,
            },
        }
        this.ctx.registerNativeCap(pressureSensorCapability, provider)
        return
      }
      case 'ambientLight': {
        const provider: InferNativeProvider<typeof ambientLightSensorCapability> = {
          getStatus: async () =>
            this.runtimeState.getCapState<AmbientLightSensorStatus>(LIGHT_CAP) ?? {
              illuminance: null,
              lastFetchedAt: 0,
            },
        }
        this.ctx.registerNativeCap(ambientLightSensorCapability, provider)
        return
      }
    }
  }
}

/** The quantity a numeric reading is in, written once on the device (D944). */
function quantityOf(reading: PersonalReadingKind): { quantity?: 'count' | 'information' } {
  if (reading === 'steps') return { quantity: 'count' }
  if (reading === 'freeStorage') return { quantity: 'information' }
  return {}
}
