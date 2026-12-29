import {
  registerPowerSwitch,
  climateControlCapability,
  DeviceFeature,
  DeviceType,
  coverCapability,
  lockControlCapability,
  switchCapability,
  type ClimateControlStatus,
  type CoverStatus,
  type DeviceContext,
  type IDeviceRuntimeState,
  type InferNativeProvider,
  type LockControlStatus,
  type LockOperation,
  type SwitchStatus,
} from '@dominevo/types'
import type { HmChannel, HmCustomEntity, HmValue, ValueChangedEvent } from 'nodehomematic'
import { z } from 'zod'
import {
  HM_DEFAULT_RESTORE_TARGET_C,
  HM_OFF_SETPOINT_C,
  decodeClimate,
  decodeClimateDemand,
  decodeCover,
  decodeLock,
  readLock,
  isHmOffSetpoint,
  toHmClimateMode,
} from '../homematic-decode.js'
import { COLD_CLIMATE, COLD_COVER, COLD_LOCK, COLD_SWITCH } from './hm-cold-start.js'
import { changeStamp, stampCover, type HmValueOrigin } from './hm-change-stamp.js'
import { blankReading } from './hm-forget-reading.js'
import { hmClimateLimits, withHmClimateLimits, type HmClimateLimits } from './hm-climate-limits.js'
import {
  HM_BATTERY_CAP,
  decodeBatteryPush,
  isBatteryDatapoint,
  registerChildBatteryCap,
} from './hm-battery.js'
import type { HmValueFeed } from './hm-value-feed.js'

/** The library's climate entity: the member of its custom-entity union this actuator reads. */
type HmClimateEntity = Extract<HmCustomEntity, { kind: 'climate' }>

/** The numbers a thermostat only measures, and the `climate-control` field each is shown in. */
const CLIMATE_MEASUREMENTS: ReadonlyMap<string, string> = new Map([
  ['ACTUAL_TEMPERATURE', 'currentTemp'],
  ['HUMIDITY', 'currentHumidity'],
])

/** The custom-entity kinds a Homematic actuator child (or a folded container) is built from. */
export const HM_ACTUATOR_KINDS = ['switch', 'cover', 'light', 'lock', 'climate'] as const
export const hmActuatorKindSchema = z.enum(HM_ACTUATOR_KINDS)
export type HmActuatorKind = z.infer<typeof hmActuatorKindSchema>

/**
 * The Dominevo device type an actuator of this kind is created with. A `light` entity is a
 * `Light` whose control surface is the switch cap (see {@link HmActuatorBehavior}).
 */
export function deviceTypeOfActuatorKind(kind: HmActuatorKind): DeviceType {
  switch (kind) {
    case 'switch':
      return DeviceType.Switch
    case 'cover':
      return DeviceType.Cover
    case 'light':
      return DeviceType.Light
    case 'lock':
      return DeviceType.Lock
    case 'climate':
      return DeviceType.Climate
  }
}

/** A cover's `stop` drives the channel's real STOP (`coverStop`). */
export function actuatorFeatures(kind: HmActuatorKind): readonly DeviceFeature[] {
  return kind === 'cover' ? [DeviceFeature.CoverStoppable] : []
}

/** What an actuator's behaviour needs to know about the entity it drives. */
export interface HmActuatorFacts {
  /** CCU device address. */
  readonly address: string
  /** Custom-entity (command) channel address. */
  readonly channel: string
  readonly kind: HmActuatorKind
  /** Carries `battery` when this actuator hosts the device's battery cap. */
  readonly capabilities: readonly string[]
}

/** The device that mounts the behaviour: an actuator child, or a container folded into its actuator. */
export interface HmActuatorHost {
  readonly id: number
  readonly ctx: DeviceContext
  readonly runtimeState: IDeviceRuntimeState
}

/** The channel type of a floor-heating relay's demand report (HmIP-BWTH `:8`). */
const FLOOR_DIRECT_CHANNEL_TYPE = 'CLIMATECONTROL_FLOOR_DIRECT_TRANSMITTER'

function isFloorDirect(channel: HmChannel): boolean {
  return channel.type === FLOOR_DIRECT_CHANNEL_TYPE
}

/**
 * The behaviour of ONE Homematic actuator — switch / cover / light / lock / climate —
 * mounted by the actuator child (`HmActuatorDevice`) and, once a container folds into its
 * only actuator (planning#1445), by the container (`HmContainerDevice`). The control cap is
 * wired against the library custom-entity channel, so `coverOpen` / `switchTurnOn` / …
 * dispatch to the channel the facade requires; status flows back through the entity's
 * {@link HmValueFeed}, decoded by the pure decoders. One implementation, two hosts.
 */
export class HmActuatorBehavior {
  /** The actuator cap name actually registered (drives decode routing). */
  private registeredCap: string | null = null
  /** Last setpoint above {@link HM_OFF_SETPOINT_C}; HmIP OFF leaves target at 4.5. */
  private climateRestoreTargetC: number | null = null
  /** The setpoint description answered since this start (a description with no limit counts). */
  private climateLimitsRead = false
  /** The cover's `LEVEL` was not lost since it was last told. */
  private coverPositionKnown = true
  /** The cover's activity is unread and ended a move: its rest was taken from the position. */
  private coverRestAssumed = false
  /** The `battery` cap is registered here: LOW_BAT / OPERATING_VOLTAGE are read from the MAINTENANCE channel. */
  private readsMaintenanceBattery = false

  constructor(
    private readonly host: HmActuatorHost,
    private readonly feed: HmValueFeed,
    private readonly facts: HmActuatorFacts,
  ) {
    this.registerActuatorCap()
    if (facts.capabilities.includes(HM_BATTERY_CAP)) {
      this.readsMaintenanceBattery = registerChildBatteryCap(
        host.ctx,
        host.runtimeState,
        feed.resolveHmDevice(),
      )
    }
  }

  /** Start reading values: attach the feed (it seeds from the cached datapoints at once). */
  start(): void {
    this.feed.attach((event, origin) => this.handleValueChanged(event, origin))
  }

  /** A (channel, parameter) outside the entity's channels that this actuator still reads. */
  readsForeignDatapoint(channel: HmChannel, parameter: string): boolean {
    if (this.readsMaintenanceBattery && isBatteryDatapoint(channel, parameter)) return true
    // A climate reads the `STATE` of the device's floor-direct transmitter as its heat demand.
    // It is the ONLY foreign datapoint it takes: the other parameters of that channel and
    // every other channel (`:9`, `:10`) stay dropped.
    return (
      this.registeredCap === 'climate-control' && parameter === 'STATE' && isFloorDirect(channel)
    )
  }

  /** Whether a value tells the state of this actuator; `null` for a parameter that never does. */
  tellsState(parameter: string, value: HmValue): boolean | null {
    const cap = this.registeredCap
    if (cap === 'lock-control') {
      const reading = readLock(parameter, value)
      return reading === null ? null : reading !== 'unknown'
    }
    if (cap === 'switch' && parameter === 'STATE') return typeof value === 'boolean'
    if (cap === 'cover' && parameter === 'LEVEL') return typeof value === 'number'
    if (cap === 'climate-control' && parameter === 'SET_POINT_TEMPERATURE') {
      return typeof value === 'number'
    }
    return null
  }

  /** Reject an operation the underlying HmIP hardware does not support. */
  private unsupported(surface: string): never {
    throw new Error(`HmChildDevice: ${surface} not supported (address=${this.facts.address})`)
  }

  private registerActuatorCap(): void {
    switch (this.facts.kind) {
      case 'switch':
        return this.registerSwitchCap()
      case 'cover':
        return this.registerCoverCap()
      case 'lock':
        return this.registerLockCap()
      case 'climate':
        return this.registerClimateCap()
      case 'light':
        // No verified `light` facade control surface in the lib's custom
        // entities (HmLight exists but the facade exposes no brightness write
        // helper here). Register switch semantics so on/off still works.
        this.host.ctx.logger.debug('HmActuatorDevice: light kind → switch semantics', {
          tags: { deviceId: this.host.id },
          meta: { address: this.facts.address, channel: this.facts.channel },
        })
        return this.registerSwitchCap()
    }
  }

  // ── switch ───────────────────────────────────────────────────────────

  private registerSwitchCap(): void {
    const { address, channel } = this.facts
    const provider: InferNativeProvider<typeof switchCapability> = {
      getStatus: async () =>
        this.host.runtimeState.getCapState<SwitchStatus>('switch') ?? COLD_SWITCH,
      setState: async ({ on }) => {
        const facade = this.feed.requireFacade()
        if (on) await facade.switchTurnOn(address, channel)
        else await facade.switchTurnOff(address, channel)
      },
    }
    this.host.ctx.registerNativeCap(switchCapability, provider)
    this.registeredCap = 'switch'
  }

  // ── cover ────────────────────────────────────────────────────────────

  private registerCoverCap(): void {
    const { address, channel } = this.facts
    const provider: InferNativeProvider<typeof coverCapability> = {
      getStatus: async () => this.host.runtimeState.getCapState<CoverStatus>('cover') ?? COLD_COVER,
      open: async () => {
        await this.feed.requireFacade().coverOpen(address, channel)
      },
      close: async () => {
        await this.feed.requireFacade().coverClose(address, channel)
      },
      stop: async () => {
        await this.feed.requireFacade().coverStop(address, channel)
      },
      setPosition: async ({ position }) => {
        await this.feed.requireFacade().coverSetPosition(address, channel, position)
      },
      // HmIP-BROLL roller shutters have no slat tilt; no facade helper.
      setTiltPosition: async () => this.unsupported('cover tilt'),
    }
    this.host.ctx.registerNativeCap(coverCapability, provider)
    this.registeredCap = 'cover'
  }

  // ── lock-control ─────────────────────────────────────────────────────

  private registerLockCap(): void {
    const { address, channel } = this.facts
    const provider: InferNativeProvider<typeof lockControlCapability> = {
      getStatus: async () =>
        this.host.runtimeState.getCapState<LockControlStatus>('lock-control') ?? COLD_LOCK,
      lock: async () => {
        await this.feed.requireFacade().lockLock(address, channel)
      },
      unlock: async () => {
        await this.feed.requireFacade().lockUnlock(address, channel)
      },
      open: async () => {
        await this.feed.requireFacade().lockOpen(address, channel)
      },
    }
    this.host.ctx.registerNativeCap(lockControlCapability, provider)
    this.registeredCap = 'lock-control'
  }

  // ── climate-control ──────────────────────────────────────────────────

  private registerClimateCap(): void {
    const { address, channel } = this.facts
    const state = this.host.runtimeState
    const provider: InferNativeProvider<typeof climateControlCapability> = {
      getStatus: async () =>
        state.getCapState<ClimateControlStatus>('climate-control') ?? COLD_CLIMATE,
      setMode: async ({ mode }) => {
        const facade = this.feed.requireFacade()
        const prev = state.getCapState<ClimateControlStatus>('climate-control') ?? COLD_CLIMATE
        const hmMode = toHmClimateMode(mode)
        const offC = this.climateOffSetpointC()
        if (hmMode === 'off' && prev.target !== null && prev.target > offC) {
          this.climateRestoreTargetC = prev.target
        }
        await facade.climateSetMode(address, channel, hmMode)
        // The library's OFF writes 4.5 °C; the device clamps it to its own
        // minimum. Write that minimum so the write and the decode agree.
        if (hmMode === 'off' && offC !== HM_OFF_SETPOINT_C) {
          await facade.climateSetTemperature(address, channel, offC)
        }
        // A setpoint write while the CCU is in AUTO becomes a manual
        // override and drops the schedule. Only heat restores the target.
        if (mode === 'heat' && (prev.mode === 'off' || isHmOffSetpoint(prev.target, offC))) {
          const restore = this.climateRestoreTargetC ?? HM_DEFAULT_RESTORE_TARGET_C
          await facade.climateSetTemperature(address, channel, restore)
        }
      },
      setTarget: async ({ target }) => {
        if (target > this.climateOffSetpointC()) {
          this.climateRestoreTargetC = target
        }
        await this.feed.requireFacade().climateSetTemperature(address, channel, target)
      },
      setPreset: async ({ preset }) => {
        await this.feed.requireFacade().climateSetBoost(address, channel, preset === 'boost')
      },
      // HmIP thermostats have no fan surface, are single-setpoint and do not
      // control humidity — reject loudly.
      setFanMode: async () => this.unsupported('climate fan mode'),
      setTargetRange: async () => this.unsupported('climate dual setpoint'),
      setTargetHumidity: async () => this.unsupported('climate humidity control'),
      setSwingVertical: async () => this.unsupported('climate vertical swing'),
      setSwingHorizontal: async () => this.unsupported('climate horizontal swing'),
    }
    this.host.ctx.registerNativeCap(climateControlCapability, provider)
    registerPowerSwitch(this.host, climateControlCapability, provider)
    this.registeredCap = 'climate-control'
  }

  /**
   * The off setpoint of THIS thermostat: the entity's own minimum setpoint
   * (the library reads it from the SETPOINT datapoint metadata), else the
   * CCU default {@link HM_OFF_SETPOINT_C}.
   */
  private climateOffSetpointC(): number {
    const entity = this.climateEntity()
    return entity === null ? HM_OFF_SETPOINT_C : entity.minTemp
  }

  /** The library's climate entity of the owned channel, or `null` while it is not resolved. */
  private climateEntity(): HmClimateEntity | null {
    const entity = this.feed.facade
      ?.customEntities()
      .find((e) => e.device === this.facts.address && e.channel === this.facts.channel)
    return entity?.kind === 'climate' ? entity : null
  }

  /**
   * The setpoint limits the device reports now, or `null` while its description cannot be read.
   * Asked of the live library, never stored at adoption, so a thermostat adopted before the
   * limits were published gets them from the values replayed at the next start (planning#1527).
   */
  private climateLimits(): HmClimateLimits | null {
    const step = this.climateEntity()?.targetTemperatureStep ?? null
    return hmClimateLimits(this.feed.resolveHmDevice(), this.facts.channel, step)
  }

  private hasFloorDirectChannel(): boolean {
    return this.feed.resolveHmDevice()?.channels.some(isFloorDirect) === true
  }

  /** Is this event the floor-direct `STATE`, as opposed to the owned channel's own? */
  private isFloorDirectState(event: ValueChangedEvent): boolean {
    if (event.parameter !== 'STATE') return false
    const channel = this.feed.resolveHmDevice()?.channels.find((c) => c.address === event.channel)
    return channel !== undefined && isFloorDirect(channel)
  }

  // ── Value-change decode (status read-back) ────────────────────────────

  private handleValueChanged(event: ValueChangedEvent, origin: HmValueOrigin): void {
    const state = this.host.runtimeState
    const now = event.ts || Date.now()
    const { parameter, value } = event
    const cap = this.registeredCap
    if (this.readsMaintenanceBattery) decodeBatteryPush(state, parameter, value, now)
    if (cap === 'switch' && parameter === 'STATE' && typeof value === 'boolean') {
      const prev = state.getCapState<SwitchStatus>('switch') ?? COLD_SWITCH
      const lastChangedAt = changeStamp(origin, now, prev.lastChangedAt, prev.on === value)
      state.setCapState('switch', { on: value, lastChangedAt })
      return
    }
    if (cap === 'cover') return this.applyCover(parameter, value, now, origin)
    if (cap === 'lock-control') return this.applyLock(parameter, value, now, origin)
    if (cap === 'climate-control') {
      const measured = value === null ? CLIMATE_MEASUREMENTS.get(parameter) : undefined
      if (measured !== undefined) blankReading(state, 'climate-control', measured)
      const stored = state.getCapState<ClimateControlStatus>('climate-control')
      const prev = stored ?? COLD_CLIMATE
      const offC = this.climateOffSetpointC()
      const decoded = this.decodeClimateEvent(prev, event, now, offC)
      // The limits ride on a slice that exists: a value nothing decoded publishes no cold slice.
      const base = decoded ?? stored ?? null
      // The description does not change between two values: it is read once per start, and
      // again on a replay (a reconnect, where it may have changed). An answer with no limit
      // in it is an answer too.
      const limits =
        base !== null && (origin === 'seed' || !this.climateLimitsRead)
          ? this.climateLimits()
          : null
      if (limits !== null) this.climateLimitsRead = true
      const next = base === null ? null : withHmClimateLimits(base, limits)
      if (decoded === null && parameter === 'SET_POINT_MODE') {
        this.host.ctx.logger.debug('Homematic climate: SET_POINT_MODE unknown — mode unchanged', {
          tags: { deviceId: this.host.id },
          meta: { value, valueType: typeof value },
        })
      }
      if (next !== null && next !== stored) {
        if (next.target !== null && next.target > offC) {
          this.climateRestoreTargetC = next.target
        }
        state.setCapState('climate-control', next)
      }
    }
  }

  /**
   * Heat demand has two sources: the floor relay's `STATE` (BWTH `:8`) and a
   * radiator valve's `LEVEL`. A device with a floor relay takes its demand from
   * there only, so a `LEVEL` it also carries cannot contradict it.
   */
  private decodeClimateEvent(
    prev: ClimateControlStatus,
    event: ValueChangedEvent,
    now: number,
    offC: number,
  ): ClimateControlStatus | null {
    const { parameter, value } = event
    if (this.isFloorDirectState(event)) {
      return decodeClimateDemand(prev, 'floor-direct-state', value, now)
    }
    if (parameter === 'LEVEL' && !this.hasFloorDirectChannel()) {
      return decodeClimateDemand(prev, 'valve-level', value, now)
    }
    return decodeClimate(prev, parameter, value, now, offC)
  }

  private applyCover(parameter: string, value: HmValue, now: number, origin: HmValueOrigin): void {
    const state = this.host.runtimeState
    const prev = state.getCapState<CoverStatus>('cover') ?? COLD_COVER
    const next = this.nextCover(prev, parameter, value, now)
    // A travel datapoint this build cannot read is the ONE thing that
    // silently costs the whole moving state, and for a long time nothing on
    // this path said a word — the value-change route logged nothing at all,
    // so "the cover never reports a move" could only be reasoned about from
    // source, never measured. It names the raw value and its type, because
    // the defect was exactly a type: `nodehomematic` hands the CONVERTED
    // enum member over, and this decoder was testing for the wire index.
    const travel = parameter === 'ACTIVITY_STATE' || parameter === 'DIRECTION'
    if (next === null && travel && value !== null) {
      this.host.ctx.logger.warn('Homematic cover: travel value not understood — state unchanged', {
        tags: { deviceId: this.host.id },
        meta: { deviceId: this.host.id, parameter, value, valueType: typeof value },
      })
    }
    if (next === null) return
    state.setCapState('cover', stampCover(origin, prev, next))
  }

  /**
   * {@link decodeCover}, for a position and an activity that can be lost one after the other, in
   * either order: a cover lost while it moved does not rest at the position it had before.
   */
  private nextCover(
    prev: CoverStatus,
    parameter: string,
    value: HmValue,
    now: number,
  ): CoverStatus | null {
    if (parameter === 'LEVEL') {
      this.coverPositionKnown = value !== null
      if (value === null) return this.coverRestAssumed ? { ...prev, state: 'stopped' } : null
      this.coverRestAssumed = false
    }
    const next = decodeCover(prev, parameter, value, now, this.coverPositionKnown)
    if (parameter !== 'LEVEL' && next !== null) this.coverRestAssumed = value === null
    return next
  }

  private applyLock(parameter: string, value: HmValue, now: number, origin: HmValueOrigin): void {
    const state = this.host.runtimeState
    const prev = state.getCapState<LockControlStatus>('lock-control') ?? COLD_LOCK
    const next = decodeLock(parameter, value, now)
    if (next === null) {
      // An UNKNOWN state writes nothing (see `decodeLock`) — and says so,
      // with whether the slice it left alone is still a placeholder.
      if (readLock(parameter, value) !== null) {
        this.host.ctx.logger.info('Homematic lock: state unknown — last one kept, unconfirmed', {
          tags: { deviceId: this.host.id },
          meta: {
            parameter,
            value,
            valueType: typeof value,
            origin,
            keptState: prev.state,
            keptPlaceholder: prev.lastChangedAt === 0,
          },
        })
      }
      return
    }
    const unchanged = next.state === prev.state
    const stamped = {
      ...next,
      lastChangedAt: changeStamp(origin, now, prev.lastChangedAt, unchanged),
    }
    const lastOperation = this.nextLockOperation(origin, prev, stamped)
    state.setCapState('lock-control', {
      ...stamped,
      ...(lastOperation !== undefined ? { lastOperation } : {}),
    })
  }

  /**
   * The slice's `lastOperation` after this datapoint. Only a LIVE change of the state is
   * an operation (a replay says what the value is, never when it moved). The HmIP-DLD
   * reports no datapoint naming who operated it (`LOCK_STATE`, `LOCK_TARGET_LEVEL` and
   * `ACTIVITY_STATE` only) and neither does the classic lock (`STATE`), so the principal is `null`, never invented. Anything else keeps
   * what the slice already said.
   */
  private nextLockOperation(
    origin: HmValueOrigin,
    prev: LockControlStatus,
    stamped: LockControlStatus,
  ): LockOperation | null | undefined {
    // A placeholder prior (nothing read yet) makes the first live value a reading, not a move.
    const moved = origin === 'live' && prev.lastChangedAt > 0 && stamped.state !== prev.state
    if (!moved) return prev.lastOperation
    if (stamped.state !== 'locked' && stamped.state !== 'unlocked') return prev.lastOperation
    return {
      operation: stamped.state === 'locked' ? 'lock' : 'unlock',
      at: stamped.lastChangedAt,
      principal: null,
    }
  }
}
