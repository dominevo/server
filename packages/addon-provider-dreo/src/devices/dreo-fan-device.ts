import {
  DeviceFeature,
  fanControlCapability,
  humiditySensorCapability,
  switchCapability,
  temperatureSensorCapability,
  type DeviceContext,
  type DeviceType,
  type FanControlStatus,
  type FanOscillationAxes,
  type FanOscillationAxis,
  type FanOscillationAxisField,
  type FanOscillationAxisName,
  type FanOscillationAxisResult,
  type HumiditySensorStatus,
  type TemperatureSensorStatus,
  type InferNativeProvider,
  type SwitchStatus,
} from '@dominevo/types'
import { DreoChildDevice } from './dreo-child-device.js'
import { DREO_ANGLE_STEP, planAxisWrites } from '../dreo-axis-plan.js'
import type { DreoAxisGeometry } from '../dreo-bridge.js'
import {
  DREO_MAX_FAN_LEVEL,
  levelToPercentage,
  percentageStep,
  percentageToLevel,
} from '../dreo-domain-mapping.js'

const SWITCH_CAP = 'switch'
const FAN_CAP = 'fan-control'

const TEMP_CAP = 'temperature-sensor'
const HUMIDITY_CAP = 'humidity-sensor'
const TEMP_COLD_START: TemperatureSensorStatus = {
  temperature: null,
  lastFetchedAt: 0,
}
const HUMIDITY_COLD_START: HumiditySensorStatus = {
  humidity: null,
  lastFetchedAt: 0,
}

/** The writable fields of one axis, as the cap method receives them. */
interface AxisSetRequest {
  readonly oscillating?: boolean
  readonly angle?: number
  readonly sweepFrom?: number
  readonly sweepTo?: number
}

/** An axis the library reports; the leaves it does not expose stay null (D393). */
function axisOf(
  oscillating: boolean | null,
  geometry: DreoAxisGeometry | null,
): FanOscillationAxis | null {
  if (oscillating === null && geometry === null) return null
  const steps = geometry !== null && (geometry.angle !== null || geometry.sweepFrom !== null)
  return {
    oscillating,
    angle: geometry?.angle ?? null,
    sweepFrom: geometry?.sweepFrom ?? null,
    sweepTo: geometry?.sweepTo ?? null,
    min: geometry?.min ?? null,
    max: geometry?.max ?? null,
    step: steps ? DREO_ANGLE_STEP : null,
    minSpan: geometry?.minSpan ?? null,
  }
}

function axesOf(
  horizontal: boolean | null,
  vertical: boolean | null,
  horizontalGeometry: DreoAxisGeometry | null,
  verticalGeometry: DreoAxisGeometry | null,
): FanOscillationAxes | undefined {
  const axes: FanOscillationAxes = {
    horizontal: axisOf(horizontal, horizontalGeometry),
    vertical: axisOf(vertical, verticalGeometry),
  }
  return axes.horizontal === null && axes.vertical === null ? undefined : axes
}

const SWITCH_COLD_START: SwitchStatus = { on: false, lastChangedAt: 0 }
const FAN_COLD_START: FanControlStatus = {
  speed: null,
  preset: '',
  availablePresets: [],
  direction: null,
  oscillating: null,
  lastChangedAt: 0,
}

/**
 * Dreo fan / air-circulator device. Registers `switch` (power) + `fan-control`
 * (speed percentage + oscillation) and maps the library `FanDevice` getters →
 * the two cap slices on every `stateChanged` push.
 *
 * Commands go through the worker and are NOT echoed into the slices: the hub holds a
 * commanded value until the device's own report confirms it (D1061). switch.setState→power;
 * fan-control.setPercentage→speed level (percentage↔level over the device's own range);
 * fan-control.setOscillating→oscillation.
 *
 * Presets are the library's own mode names (`preset` / `availablePresets`); an air circulator's
 * horizontal and vertical oscillation are the `oscillationAxes`: on/off, fixed angle, sweep bounds
 * and the model's limits per axis. A written angle is snapped to `DREO_ANGLE_STEP` and clamped to
 * the model's range, a sweep kept at least its minimum span wide (`planAxisWrites`). The ambient temperature (and humidity, when the model
 * reports it) are `temperature-sensor` / `humidity-sensor` bindings of this same device.
 */
/** What a Dreo fan offers, whether it is an accessory child or the folded container itself. */
export const DREO_FAN_FEATURES: readonly DeviceFeature[] = [
  DeviceFeature.FanSpeed,
  DeviceFeature.FanPreset,
  DeviceFeature.FanOscillating,
]

export class DreoFanDevice extends DreoChildDevice {
  override readonly features: readonly DeviceFeature[] = DREO_FAN_FEATURES

  // Widens the base's `protected` constructor to public so `dreoChildFactory`
  // can `new` it. The forward is required for the visibility change.
  // oxlint-disable-next-line no-useless-constructor
  constructor(ctx: DeviceContext, foldedType?: DeviceType) {
    super(ctx, foldedType)
  }

  protected override registerCaps(): void {
    const switchProvider: InferNativeProvider<typeof switchCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<SwitchStatus>(SWITCH_CAP) ?? SWITCH_COLD_START,
      setState: async ({ on }) => {
        await this.requireHandle().setPower(on)
      },
    }
    this.ctx.registerNativeCap(switchCapability, switchProvider)
    this.runtimeState.setCapState(SWITCH_CAP, SWITCH_COLD_START)

    const fanProvider: InferNativeProvider<typeof fanControlCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<FanControlStatus>(FAN_CAP) ?? FAN_COLD_START,
      setPercentage: async ({ speed: percentage }) => {
        const handle = this.requireHandle()
        const { speedMin, speedMax } = handle.state
        const max = speedMax ?? DREO_MAX_FAN_LEVEL
        const level = percentageToLevel(percentage, max)
        // 0% → power off; otherwise ensure power on then set the wind level.
        if (level <= 0) {
          await handle.setPower(false)
          return
        }
        if (handle.state.on !== true) await handle.setPower(true)
        await handle.setSpeed(Math.max(level, speedMin ?? 1))
      },
      setPreset: async ({ preset }) => {
        await this.requireHandle().setPreset(preset)
      },
      setOscillationAxis: async ({ axis, oscillating, angle, sweepFrom, sweepTo }) =>
        this.applyAxis(axis, { oscillating, angle, sweepFrom, sweepTo }),
      setDirection: async ({ direction }) => {
        throw new Error(`dreo fan: direction control not supported (got "${direction}")`)
      },
      setOscillating: async ({ oscillating }) => {
        await this.requireHandle().setOscillating(oscillating)
      },
    }
    this.ctx.registerNativeCap(fanControlCapability, fanProvider)
    this.runtimeState.setCapState(FAN_CAP, FAN_COLD_START)

    const tempProvider: InferNativeProvider<typeof temperatureSensorCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<TemperatureSensorStatus>(TEMP_CAP) ?? TEMP_COLD_START,
    }
    this.ctx.registerNativeCap(temperatureSensorCapability, tempProvider)
    this.runtimeState.setCapState(TEMP_CAP, TEMP_COLD_START)
  }

  /**
   * Set the fields of one axis, in order, stopping at the first refusal. An angle or sweep bound
   * is snapped to the model's step and clamped to its limits first (`planAxisWrites`).
   */
  private async applyAxis(
    axis: FanOscillationAxisName,
    request: AxisSetRequest,
  ): Promise<FanOscillationAxisResult> {
    const { oscillating, ...geometryRequest } = request
    const asksGeometry =
      request.angle !== undefined ||
      request.sweepFrom !== undefined ||
      request.sweepTo !== undefined
    if (oscillating === undefined && !asksGeometry) {
      return { status: 'refused', reason: 'nothing-to-set', detail: 'no field to set', applied: [] }
    }
    const handle = this.requireHandle()
    const applied: FanOscillationAxisField[] = []
    if (oscillating !== undefined) {
      const reported =
        axis === 'horizontal'
          ? handle.state.horizontalOscillating
          : handle.state.verticalOscillating
      if (reported === null) {
        this.ctx.logger.warn('dreo fan: axis oscillation refused, the model has no such axis', {
          tags: { deviceId: this.id },
          meta: { axis, dreoDeviceId: this.dreoDeviceId },
        })
        return {
          status: 'refused',
          reason: 'axis-not-linked',
          field: 'oscillating',
          detail: `this fan has no ${axis} oscillation axis`,
          applied: [],
        }
      }
      await handle.setAxisOscillating(axis, oscillating)
      applied.push('oscillating')
    }
    if (!asksGeometry) return { status: 'applied' }

    const geometry = axis === 'horizontal' ? handle.state.horizontalAxis : handle.state.verticalAxis
    const plan = planAxisWrites(geometry, geometryRequest)
    if (!plan.ok) {
      this.ctx.logger.warn('dreo fan: axis geometry refused, the model does not report it', {
        tags: { deviceId: this.id },
        meta: { axis, field: plan.field, dreoDeviceId: this.dreoDeviceId },
      })
      return {
        status: 'refused',
        reason: 'axis-not-linked',
        field: plan.field,
        detail: `the ${axis} ${plan.field}: ${plan.detail}`,
        applied,
      }
    }
    for (const adjustment of plan.adjustments) {
      this.ctx.logger.debug('dreo fan: axis value adjusted to the model step and limits', {
        tags: { deviceId: this.id },
        meta: { axis, ...adjustment, step: DREO_ANGLE_STEP },
      })
    }
    for (const write of plan.writes) {
      if (write.kind === 'angle') await handle.setAxisAngle(axis, write.degrees)
      else await handle.setAxisSweep(axis, write.end, write.degrees)
    }
    return { status: 'applied' }
  }

  /** Humidity is registered on the first reading: a model that never reports it gets no empty binding. */
  private humidityRegistered = false

  private ensureHumidityBinding(): void {
    if (this.humidityRegistered) return
    this.humidityRegistered = true
    const humidityProvider: InferNativeProvider<typeof humiditySensorCapability> = {
      getStatus: async () =>
        this.runtimeState.getCapState<HumiditySensorStatus>(HUMIDITY_CAP) ?? HUMIDITY_COLD_START,
    }
    this.ctx.registerNativeCap(humiditySensorCapability, humidityProvider)
    this.runtimeState.setCapState(HUMIDITY_CAP, HUMIDITY_COLD_START)
  }

  protected override recomputeSlices(): void {
    const handle = this.resolveHandle()
    if (handle === null) return
    const {
      on,
      speed,
      speedMax,
      oscillating,
      horizontalOscillating,
      verticalOscillating,
      horizontalAxis,
      verticalAxis,
      preset,
      presets,
      temperature,
      humidity,
    } = handle.state
    const max = speedMax ?? DREO_MAX_FAN_LEVEL
    const now = Date.now()

    const switchSlice: SwitchStatus = { on, lastChangedAt: now }
    this.runtimeState.setCapState(SWITCH_CAP, switchSlice)

    const axes = axesOf(horizontalOscillating, verticalOscillating, horizontalAxis, verticalAxis)
    const axesSlice = axes === undefined ? {} : { oscillationAxes: axes }
    const fanSlice: FanControlStatus = {
      speed: speed === null ? null : levelToPercentage(speed, max),
      percentageStep: percentageStep(max),
      preset: preset ?? '',
      availablePresets: presets ?? [],
      direction: null,
      oscillating,
      ...axesSlice,
      lastChangedAt: now,
    }
    this.runtimeState.setCapState(FAN_CAP, fanSlice)

    if (temperature !== null) {
      this.runtimeState.setCapState(TEMP_CAP, {
        temperature,
        lastFetchedAt: now,
      })
    }
    if (humidity !== null) {
      this.ensureHumidityBinding()
      this.runtimeState.setCapState(HUMIDITY_CAP, {
        humidity,
        lastFetchedAt: now,
      })
    }
  }
}
