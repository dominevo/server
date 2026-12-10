/**
 * The double-press opt-in of an `event-emitter` device (D1150): where it is
 * kept, how it is edited, and what it adds to the device's own surface.
 *
 * - STORED only in the per-device settings store (`ctx.settings`), two keys.
 *   The gate's copy is read from it at registration and written through on
 *   every change; nothing else holds the value.
 * - EDITED as a derived-form device setting (D14): the kernel installs
 *   `getOptions` and `setSettings` on the provider at `registerNativeCap`, so
 *   no driver writes a contribution.
 * - VISIBLE in the device's vocabulary: while opted in, every `press` entry
 *   has a `double-press` twin (same button), so a rule or a linked trigger
 *   filtering `kinds: ['double-press']` finds it. Opting out removes them.
 */
import {
  DOUBLE_PRESS_DEFAULT_WINDOW_MS,
  DOUBLE_PRESS_EVENT_ID,
  DOUBLE_PRESS_MAX_WINDOW_MS,
  DOUBLE_PRESS_MIN_WINDOW_MS,
  DoublePressSettingsPatchSchema,
  EventEmitterStatusSchema,
  conventionalEventVocabulary,
  eventTypesOfVocabulary,
  findVocabularyEntry,
  readEventVocabulary,
} from '@dominevo/types/addon'
import type {
  DoublePressOptions,
  EventFire,
  EventVocabularyEntry,
  EventVocabularyKind,
  IEventBus,
  IScopedLogger,
  RuntimeWriteFilter,
} from '@dominevo/types'
import { DoublePressGate, gateEventBus, type DoublePressConfig } from './double-press-gate.js'

const KEY_ENABLED = 'doublePressEnabled'
const KEY_WINDOW = 'doublePressWindowMs'
const CAP = 'event-emitter'

/** The slice of the device settings store this module reads and writes. */
export interface DoublePressSettingsStore {
  read(deviceId: number): Promise<Readonly<Record<string, unknown>>>
  write(deviceId: number, patch: Readonly<Record<string, unknown>>): Promise<void>
}

/** The device's `event-emitter` slice, as far as this module needs it. */
export interface DoublePressSlice {
  get(): unknown
  patch(partial: Record<string, unknown>): void
  subscribe(cb: () => void): () => void
  /** Put `filter` in front of the driver's writes of the slice (when the state supports it). */
  filterWrites?(filter: RuntimeWriteFilter): void
}

export interface DoublePressDeviceDeps {
  readonly deviceId: number
  readonly logger: Pick<IScopedLogger, 'warn' | 'info'>
  readonly eventBus: IEventBus
  readonly store: DoublePressSettingsStore | undefined
  /** `null` until the device's constructor bound its runtime state. */
  readonly slice: () => DoublePressSlice | null
}

export function configOf(stored: Readonly<Record<string, unknown>>): DoublePressConfig {
  const windowMs = stored[KEY_WINDOW]
  return {
    enabled: stored[KEY_ENABLED] === true,
    windowMs:
      typeof windowMs === 'number' &&
      Number.isInteger(windowMs) &&
      windowMs >= DOUBLE_PRESS_MIN_WINDOW_MS &&
      windowMs <= DOUBLE_PRESS_MAX_WINDOW_MS
        ? windowMs
        : DOUBLE_PRESS_DEFAULT_WINDOW_MS,
  }
}

function pressEntries(vocabulary: readonly EventVocabularyEntry[]): EventVocabularyEntry[] {
  return vocabulary.filter(
    (entry) => entry.id !== DOUBLE_PRESS_EVENT_ID && kindOfEntry(entry) === 'press',
  )
}

function kindOfEntry(entry: EventVocabularyEntry): EventVocabularyKind | undefined {
  return entry.kind ?? conventionalEventVocabulary([entry.id])[0]?.kind
}

/** Which (token, button) pairs a vocabulary names: what "already in step" compares. */
function signatureOf(vocabulary: readonly EventVocabularyEntry[]): string {
  return vocabulary.map((entry) => `${entry.id}\u0000${entry.source?.id ?? ''}`).join('\u0001')
}

/** `vocabulary` with a `double-press` twin per `press` entry when `enabled`, none otherwise. */
export function withDoublePressEntries(
  vocabulary: readonly EventVocabularyEntry[],
  enabled: boolean,
): EventVocabularyEntry[] {
  const own = vocabulary.filter((entry) => entry.id !== DOUBLE_PRESS_EVENT_ID)
  if (!enabled) return own
  const twins = new Map<string, EventVocabularyEntry>()
  for (const entry of pressEntries(own)) {
    twins.set(entry.source?.id ?? '', {
      id: DOUBLE_PRESS_EVENT_ID,
      label: 'Double press',
      description: 'Two presses within the double-press window, set on this device',
      kind: 'double-press',
      ...(entry.source !== undefined ? { source: entry.source } : {}),
    })
  }
  return [...own, ...twins.values()]
}

/** One device's gate, its bus, and the provider methods that edit it. */
export class DoublePressDevice {
  readonly eventBus: IEventBus
  readonly #deps: DoublePressDeviceDeps
  readonly #gate: DoublePressGate
  #config: DoublePressConfig = {
    enabled: false,
    windowMs: DOUBLE_PRESS_DEFAULT_WINDOW_MS,
  }
  #unsubscribe: (() => void) | null = null
  #releasing = false
  #disposed = false
  #filterInstalled = false

  constructor(deps: DoublePressDeviceDeps) {
    this.#deps = deps
    this.#gate = new DoublePressGate({
      deviceId: deps.deviceId,
      logger: deps.logger,
      kindOf: (fire) => this.#kindOf(fire),
      emit: (event) => deps.eventBus.emit(event),
      onRelease: (fire) => this.#released(fire),
    })
    this.eventBus = gateEventBus(deps.eventBus, this.#gate)
  }

  /** The slice now names `fire` as the last event: the bus has just carried it. */
  #released(fire: EventFire): void {
    const slice = this.#deps.slice()
    if (slice === null) return
    const count = Reflect.get(slice.get() ?? {}, 'eventCountSinceStart')
    this.#releasing = true
    try {
      slice.patch({
        lastEvent: fire,
        eventCountSinceStart: typeof count === 'number' ? count + 1 : 1,
      })
    } finally {
      this.#releasing = false
    }
  }

  /**
   * While opted in, a driver's write keeps the slice's `lastEvent` and count
   * as they are: a press the gate still holds must not be visible there, or a
   * reader that re-emits from the slice would fire the single early. Only the
   * gate moves them, when it releases (`#released`).
   */
  readonly #writeFilter: RuntimeWriteFilter = (next, current) => {
    if (this.#releasing || !this.#config.enabled) return next
    return {
      ...next,
      lastEvent: current?.['lastEvent'] ?? null,
      eventCountSinceStart: current?.['eventCountSinceStart'] ?? 0,
    }
  }

  #kindOf(fire: EventFire): EventVocabularyKind | undefined {
    const parsed = EventEmitterStatusSchema.safeParse(this.#deps.slice()?.get())
    const declared = parsed.success
      ? findVocabularyEntry(readEventVocabulary(parsed.data), fire.eventType, fire.sourceId)
      : undefined
    return declared?.kind ?? conventionalEventVocabulary([fire.eventType])[0]?.kind
  }

  /**
   * Read the opt-in from the store and start keeping the vocabulary in step.
   * A store that does not answer leaves the device not opted in (its presses
   * go out at once, and the failure is logged); the write filter and the
   * subscription are installed either way, so a later `setSettings` works.
   */
  async attach(): Promise<void> {
    const { store, deviceId, logger } = this.#deps
    if (store !== undefined) {
      try {
        this.#config = configOf(await store.read(deviceId))
      } catch (err) {
        logger.warn('double-press: reading the opt-in failed, presses pass through', {
          tags: { deviceId },
          meta: { error: err instanceof Error ? err.message : String(err) },
        })
      }
    }
    if (this.#disposed) return
    this.#gate.setConfig(this.#config)
    const slice = this.#deps.slice()
    if (!this.#filterInstalled && slice?.filterWrites !== undefined) {
      slice.filterWrites(this.#writeFilter)
      this.#filterInstalled = true
    }
    this.#unsubscribe?.()
    this.#unsubscribe = slice?.subscribe(() => this.syncVocabulary()) ?? null
    this.syncVocabulary()
  }

  /** Make the slice's vocabulary say what the opt-in says. Idempotent. */
  syncVocabulary(): void {
    const slice = this.#deps.slice()
    const parsed = EventEmitterStatusSchema.safeParse(slice?.get())
    if (slice === null || !parsed.success) return
    const current = readEventVocabulary(parsed.data)
    const next = withDoublePressEntries(current, this.#config.enabled)
    if (signatureOf(next) === signatureOf(current)) return
    slice.patch({ vocabulary: next, eventTypes: eventTypesOfVocabulary(next) })
  }

  getOptions(): DoublePressOptions {
    const parsed = EventEmitterStatusSchema.safeParse(this.#deps.slice()?.get())
    const vocabulary = parsed.success ? readEventVocabulary(parsed.data) : []
    return {
      supported: pressEntries(vocabulary).length > 0,
      enabled: this.#config.enabled,
      windowMs: this.#config.windowMs,
      minWindowMs: DOUBLE_PRESS_MIN_WINDOW_MS,
      maxWindowMs: DOUBLE_PRESS_MAX_WINDOW_MS,
    }
  }

  async setSettings(settings: unknown): Promise<void> {
    const { store, deviceId } = this.#deps
    if (store === undefined) throw new Error(`device ${deviceId}: no settings store to keep it in`)
    const patch = DoublePressSettingsPatchSchema.parse(settings)
    const next: DoublePressConfig = {
      enabled: patch.enabled ?? this.#config.enabled,
      windowMs: patch.windowMs ?? this.#config.windowMs,
    }
    await store.write(deviceId, {
      [KEY_ENABLED]: next.enabled,
      [KEY_WINDOW]: next.windowMs,
    })
    this.#config = next
    this.#gate.setConfig(next)
    this.syncVocabulary()
  }

  /**
   * The provider, plus the two methods it did not write. A plain object whose
   * every method is the provider's own: a class instance's PROTOTYPE methods
   * are copied across too, bound to the instance (a spread would drop them,
   * and its private fields with them). Other caps pass unchanged.
   */
  wrapProvider<P extends object>(capName: string, provider: P): P {
    if (capName !== CAP) return provider
    const wrapped: P = { ...provider }
    const define = (name: string, value: unknown): void => {
      Object.defineProperty(wrapped, name, {
        value,
        enumerable: true,
        configurable: true,
        writable: true,
      })
    }
    for (
      let proto: object | null = Object.getPrototypeOf(provider);
      proto !== null && proto !== Object.prototype;
      proto = Object.getPrototypeOf(proto)
    ) {
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (name === 'constructor' || Object.hasOwn(wrapped, name)) continue
        const value: unknown = Reflect.get(provider, name)
        if (typeof value === 'function') define(name, value.bind(provider))
      }
    }
    const has = (name: string): boolean => typeof Reflect.get(wrapped, name) === 'function'
    if (!has('getOptions')) define('getOptions', async () => this.getOptions())
    if (!has('setSettings')) {
      define('setSettings', async (input: { settings: unknown }) =>
        this.setSettings(input.settings),
      )
    }
    return wrapped
  }

  /** The device is gone: no more writes to filter, nothing held may emit. */
  dispose(): void {
    this.#disposed = true
    this.#unsubscribe?.()
    this.#unsubscribe = null
    this.#gate.dropAll('device removed')
  }
}
