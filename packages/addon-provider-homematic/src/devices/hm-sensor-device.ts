import { z } from 'zod'
import {
  DeviceRole,
  ambientRoleVerdict,
  errMsg,
  persistedRoleOf,
  motionCapability,
  type DeviceContext,
  type InferNativeProvider,
  type MotionStatus,
  type PowerMeterStatus,
} from '@dominevo/types'
import type { HmValue, ValueChangedEvent } from 'nodehomematic'
import { sensorRoleOf } from './hm-entity-spec.js'
import { HmChildDevice, hmChildSchema } from './hm-child-device.js'
import {
  registerAmbientLightCap,
  registerHumidityCap,
  registerPowerMeterCap,
  registerTemperatureCap,
} from '../homematic-sensor-caps.js'
import { COLD_MOTION } from './hm-cold-start.js'
import { HM_BATTERY_CAP, decodeBatteryPush, registerChildBatteryCap } from './hm-battery.js'
import { changeStamp, type HmValueOrigin } from './hm-change-stamp.js'
import { blankReading, dropReading } from './hm-forget-reading.js'

/** Sensor child config: the source channel + the cap(s) it registers. */
export const hmSensorSchema = hmChildSchema.extend({
  channel: z.string().min(1).describe('Source channel address'),
  capabilities: z.array(z.string()).min(1),
  role: z.string().optional(),
  /** The role the channel type alone gives the device (before a multi-reading sensor became an ambient monitor). */
  channelRole: z.string().optional(),
  /** The one-time ambient-monitor role decision was taken for this device. */
  ambientRoleReviewed: z.boolean().optional(),
})

/** The measurements a sensor shows, by CCU parameter: the cap, and the field of its slice. */
const MEASUREMENTS: ReadonlyMap<string, readonly [cap: string, field: string]> = new Map([
  ['ACTUAL_TEMPERATURE', ['temperature-sensor', 'temperature']],
  ['HUMIDITY', ['humidity-sensor', 'humidity']],
  ['ILLUMINATION', ['ambient-light-sensor', 'illuminance']],
])

/** The same for the energy meter, whose slice leaves out a field it has no value for. */
const POWER_FIELDS: ReadonlyMap<string, string> = new Map([
  ['POWER', 'power'],
  ['ENERGY_COUNTER', 'energy'],
  ['VOLTAGE', 'voltage'],
  ['CURRENT', 'current'],
])

export type HmSensorConfig = z.infer<typeof hmSensorSchema>

/**
 * One Homematic read-only sensor accessory child — temperature / humidity /
 * ambient-light / power-meter / motion. Registers the caps named in
 * `config.capabilities` via the existing `homematic-sensor-caps.ts` helpers
 * and decodes facade `valueChanged` pushes into their slices, mirroring the
 * legacy flat device's `decodeSensorPush` / `decodePowerPush` routing.
 */
export class HmSensorDevice extends HmChildDevice<typeof hmSensorSchema> {
  private readonly caps: ReadonlySet<string>

  constructor(ctx: DeviceContext) {
    super(ctx, hmSensorSchema)
    this.caps = new Set(this.config.values.capabilities)
    this.registerSensorCaps()
    this.attachValueChangedListener((event, origin) => this.handleValueChanged(event, origin))
    this.watchBatteryConfig()
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    await this.reviewRole()
  }

  /**
   * A multi-reading sensor adopted before `ambient-monitor` existed carries the role
   * its channel type gave it (`channelRole`, or `role` on the oldest rows). Move it
   * once; a role that is not that one was chosen by the operator and stays.
   */
  private async reviewRole(): Promise<void> {
    const { capabilities, channelRole, role, ambientRoleReviewed } = this.config.values
    const wanted = sensorRoleOf(null, capabilities)
    const current = persistedRoleOf(this.ctx.deviceMeta)
    const verdict = ambientRoleVerdict({
      current,
      wanted,
      replaces: channelRole ?? role ?? null,
      reviewed: ambientRoleReviewed === true,
    })
    if (verdict.action === 'kept') {
      if (verdict.markReviewed) await this.config.setAll({ ambientRoleReviewed: true })
      this.ctx.logger.info('homematic: role kept: operator-chosen or unknown', {
        tags: { deviceId: this.id },
        meta: { role: current },
      })
    }
    if (verdict.action !== 'set' || wanted === null) return
    try {
      await this.ctx.api.deviceManager.setRole.mutate({ deviceId: this.id, role: wanted })
      // Stored only after the hub took the role: a failed call retries at the next start.
      await this.config.setAll({
        ambientRoleReviewed: true,
        role: DeviceRole.AmbientMonitor,
      })
      this.ctx.logger.info('homematic: sensor role set to ambient monitor', {
        tags: { deviceId: this.id },
        meta: { replaced: current, caps: capabilities.join(',') },
      })
    } catch (err) {
      this.ctx.logger.warn('homematic: sensor role was not set', {
        tags: { deviceId: this.id },
        meta: { error: errMsg(err) },
      })
    }
  }

  private registerSensorCaps(): void {
    for (const cap of this.caps) {
      switch (cap) {
        case 'temperature-sensor':
          registerTemperatureCap(this.ctx, this.runtimeState)
          break
        case 'humidity-sensor':
          registerHumidityCap(this.ctx, this.runtimeState)
          break
        case 'ambient-light-sensor':
          registerAmbientLightCap(this.ctx, this.runtimeState)
          break
        case 'power-meter':
          registerPowerMeterCap(this.ctx, this.runtimeState)
          break
        case 'motion':
          this.registerMotionCap()
          break
        case HM_BATTERY_CAP:
          this.readsMaintenanceBattery = registerChildBatteryCap(
            this.ctx,
            this.runtimeState,
            this.resolveHmDevice(),
          )
          break
        default:
          this.ctx.logger.debug('HmSensorDevice: cap not wired', {
            meta: { cap, address: this.address, channel: this.channel },
          })
          break
      }
    }
  }

  private registerMotionCap(): void {
    const provider: InferNativeProvider<typeof motionCapability> = {
      getStatus: async () => this.runtimeState.getCapState<MotionStatus>('motion') ?? COLD_MOTION,
      isDetected: async () =>
        (this.runtimeState.getCapState<MotionStatus>('motion') ?? COLD_MOTION).detected,
    }
    this.ctx.registerNativeCap(motionCapability, provider)
  }

  /** Only motion is a state: a measurement carries the time it was fetched. */
  protected override tellsState(parameter: string, value: HmValue): boolean | null {
    if (!this.caps.has('motion') || parameter !== 'MOTION') return null
    return typeof value === 'boolean'
  }

  private handleValueChanged(event: ValueChangedEvent, origin: HmValueOrigin): void {
    const now = event.ts || Date.now()
    const { parameter, value } = event
    if (this.readsMaintenanceBattery) decodeBatteryPush(this.runtimeState, parameter, value, now)
    if (this.caps.has('motion') && parameter === 'MOTION' && typeof value === 'boolean') {
      const known = this.runtimeState.getCapState<MotionStatus>('motion')
      const prev = known ?? COLD_MOTION
      // `lastDetectedAt` is motion's CHANGE stamp: a replayed `true` is a
      // detection only when the last known slice was at rest (`hm-change-stamp.ts`). Measurements below keep `now` — a fetch time.
      this.runtimeState.setCapState('motion', {
        detected: value,
        lastDetectedAt: value
          ? changeStamp(origin, now, prev.lastDetectedAt, prev.detected, known !== undefined)
          : prev.lastDetectedAt,
        autoClearAfterMs: null,
      })
    }
    this.decodeSensorPush(parameter, value, now)
  }

  /** The measurement is no longer known, so the last one is not shown as the present one. */
  private forgetMeasurement(parameter: string): void {
    const [cap, field] = MEASUREMENTS.get(parameter) ?? []
    if (cap !== undefined && field !== undefined && this.caps.has(cap)) {
      blankReading(this.runtimeState, cap, field)
    }
    const powerField = POWER_FIELDS.get(parameter)
    if (powerField !== undefined && this.caps.has('power-meter')) {
      dropReading(this.runtimeState, 'power-meter', powerField)
    }
  }

  private decodeSensorPush(parameter: string, value: HmValue, now: number): void {
    if (value === null) return this.forgetMeasurement(parameter)
    if (typeof value !== 'number') return
    if (this.caps.has('temperature-sensor') && parameter === 'ACTUAL_TEMPERATURE') {
      this.runtimeState.setCapState('temperature-sensor', {
        temperature: value,
        lastFetchedAt: now,
      })
    }
    if (this.caps.has('humidity-sensor') && parameter === 'HUMIDITY') {
      this.runtimeState.setCapState('humidity-sensor', { humidity: value, lastFetchedAt: now })
    }
    if (this.caps.has('ambient-light-sensor') && parameter === 'ILLUMINATION') {
      this.runtimeState.setCapState('ambient-light-sensor', {
        illuminance: Math.max(0, value),
        lastFetchedAt: now,
      })
    }
    this.decodePowerPush(parameter, value, now)
  }

  /** Decode HmIP energy-meter parameters into the power-meter slice. */
  private decodePowerPush(parameter: string, value: number, now: number): void {
    if (!this.caps.has('power-meter')) return
    const prev = this.runtimeState.getCapState<PowerMeterStatus>('power-meter') ?? {
      lastFetchedAt: 0,
    }
    switch (parameter) {
      case 'POWER':
        this.runtimeState.setCapState('power-meter', { ...prev, power: value, lastFetchedAt: now })
        return
      case 'ENERGY_COUNTER':
        // HmIP ENERGY_COUNTER is in Wh — normalise to kWh.
        this.runtimeState.setCapState('power-meter', {
          ...prev,
          energy: value / 1000,
          lastFetchedAt: now,
        })
        return
      case 'VOLTAGE':
        this.runtimeState.setCapState('power-meter', {
          ...prev,
          voltage: value,
          lastFetchedAt: now,
        })
        return
      case 'CURRENT':
        // HmIP CURRENT is in mA — normalise to A.
        this.runtimeState.setCapState('power-meter', {
          ...prev,
          current: value / 1000,
          lastFetchedAt: now,
        })
        return
      default:
        return
    }
  }
}
