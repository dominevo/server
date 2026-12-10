/**
 * Double press, synthesised at the source (D1150).
 *
 * A device that opted in (a device setting, `double-press-settings.ts`) has
 * its `press` held for the window by the gate this module builds. A second
 * press of the SAME button inside the window becomes ONE derived event of
 * kind `double-press` and no single; a press nobody pairs is released as the
 * single when the window ends, so it arrives late by the window and by nothing
 * else. Buttons never pair across `sourceId`. A device that did not opt in is
 * never touched: the event goes on the same synchronous call.
 *
 * The gate sits on the bus the device's driver emits through, in the owner's
 * process, so every provider of an `event-emitter` gets it without a line of
 * its own. Events are telemetry (D8): a held press lost to a crash is one
 * missed press, and an abandoned hold is released and logged, never dropped
 * silently (D391).
 */
import {
  DOUBLE_PRESS_EVENT_ID,
  EventCategory,
  EventFireSchema,
  createEvent,
} from '@dominevo/types/addon'
import type {
  EventFire,
  EventVocabularyKind,
  IEventBus,
  IScopedLogger,
  SystemEvent,
} from '@dominevo/types'

/** What an opted-in device runs with. `null` on the gate means "not opted in". */
export interface DoublePressConfig {
  readonly enabled: boolean
  readonly windowMs: number
}

export interface DoublePressGateDeps {
  readonly deviceId: number
  readonly logger: Pick<IScopedLogger, 'warn' | 'info'>
  /** The vocabulary kind of a fire, or `undefined` when it names none. */
  kindOf(fire: EventFire): EventVocabularyKind | undefined
  /** The real emission: the bus underneath the gate. */
  emit(event: SystemEvent): void
  /**
   * Told of each fire of an opted-in device the moment it is RELEASED to the
   * bus (a pass-through, the single after the window, a double), so the
   * slice's `lastEvent` only ever names what the bus has carried.
   */
  onRelease(fire: EventFire): void
}

interface HeldPress {
  readonly event: SystemEvent
  readonly fire: EventFire
  readonly timer: ReturnType<typeof setTimeout>
}

export class DoublePressGate {
  readonly #deps: DoublePressGateDeps
  readonly #held = new Map<string, HeldPress>()
  /** `undefined`: the opt-in is not read yet. `null`: read, and the device is not opted in. */
  #config: DoublePressConfig | null | undefined = undefined

  constructor(deps: DoublePressGateDeps) {
    this.#deps = deps
  }

  /** A new opt-in. A hold the new config no longer covers is released first. */
  setConfig(config: DoublePressConfig | null): void {
    if (config === null || !config.enabled) this.releaseAll('opt-in turned off')
    this.#config = config
  }

  /**
   * Whether the gate has anything to do with this device's fires. A device
   * that is read and not opted in is never touched, and costs a field read.
   */
  get engaged(): boolean {
    const config = this.#config
    return config === undefined || (config !== null && config.enabled)
  }

  /** Whether `event` is a fire of THIS device, parsed; `null` for anything else. */
  ownFire(event: SystemEvent): EventFire | null {
    if (event.category !== EventCategory.EventEmitted) return null
    const parsed = EventFireSchema.safeParse(event.data)
    if (!parsed.success || parsed.data.deviceId !== this.#deps.deviceId) return null
    return parsed.data
  }

  /** Take a fire of this device: hold it, pair it, or pass it on. */
  offer(event: SystemEvent): void {
    const config = this.#config
    const fire = this.ownFire(event)
    if (config === undefined) {
      if (fire !== null) {
        this.#deps.logger.info('double-press: event passed through, the opt-in is not read yet', {
          tags: { deviceId: this.#deps.deviceId },
          meta: { eventType: fire.eventType, sourceId: fire.sourceId ?? '' },
        })
      }
      this.#deps.emit(event)
      return
    }
    if (config === null || !config.enabled || fire === null) {
      this.#deps.emit(event)
      return
    }
    if (this.#deps.kindOf(fire) !== 'press') {
      this.#deps.emit(event)
      this.#deps.onRelease(fire)
      return
    }
    const key = fire.sourceId ?? ''
    const held = this.#held.get(key)
    if (held !== undefined) {
      clearTimeout(held.timer)
      this.#held.delete(key)
      this.#emitDouble(event, fire)
      return
    }
    const timer = setTimeout(() => this.#release(key), config.windowMs)
    this.#held.set(key, { event, fire, timer })
  }

  /** Release every hold now (opt-in off, device gone). Nothing is dropped. */
  releaseAll(reason: string): void {
    for (const key of [...this.#held.keys()]) this.#release(key, reason)
  }

  /**
   * The device is gone: nothing may be emitted for it any more. Every hold is
   * dropped, and each one is logged (D391).
   */
  dropAll(reason: string): void {
    for (const [key, held] of [...this.#held]) {
      clearTimeout(held.timer)
      this.#held.delete(key)
      this.#deps.logger.warn('double-press: held press dropped', {
        tags: { deviceId: this.#deps.deviceId },
        meta: { reason, eventType: held.fire.eventType, sourceId: key },
      })
    }
  }

  #release(key: string, abandonedBecause?: string): void {
    const held = this.#held.get(key)
    if (held === undefined) return
    clearTimeout(held.timer)
    this.#held.delete(key)
    if (abandonedBecause !== undefined) {
      this.#deps.logger.info('double-press: held press released early', {
        tags: { deviceId: this.#deps.deviceId },
        meta: {
          reason: abandonedBecause,
          eventType: held.fire.eventType,
          sourceId: key,
        },
      })
    }
    try {
      this.#deps.emit(held.event)
      this.#deps.onRelease(held.fire)
    } catch (err) {
      this.#deps.logger.warn('double-press: releasing a held press failed', {
        tags: { deviceId: this.#deps.deviceId },
        meta: {
          error: err instanceof Error ? err.message : String(err),
          sourceId: key,
        },
      })
    }
  }

  #emitDouble(second: SystemEvent, fire: EventFire): void {
    const derived: EventFire = {
      ...fire,
      eventType: DOUBLE_PRESS_EVENT_ID,
      data: { ...fire.data, derivedFrom: fire.eventType },
    }
    this.#deps.emit(createEvent(EventCategory.EventEmitted, second.source, derived))
    this.#deps.onRelease(derived)
  }
}

/**
 * `inner`, except that the fires of the gate's own device go through the gate.
 * Same object otherwise: every other method answers from `inner`.
 */
export function gateEventBus(inner: IEventBus, gate: DoublePressGate): IEventBus {
  return new Proxy(inner, {
    get(target, prop) {
      if (prop === 'emit') {
        return (event: SystemEvent): void => {
          if (!gate.engaged || gate.ownFire(event) === null) target.emit(event)
          else gate.offer(event)
        }
      }
      const value: unknown = Reflect.get(target, prop)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
