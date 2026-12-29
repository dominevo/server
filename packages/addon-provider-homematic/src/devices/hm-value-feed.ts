import type { DeviceContext } from '@dominevo/types'
import type {
  HmChannel,
  HmDataPoint,
  HmDevice,
  HmValue,
  Homematic,
  ValueChangedEvent,
} from 'nodehomematic'
import { homematicFacades } from '../homematic-facade-resolver.js'
import type { HmValueOrigin } from './hm-change-stamp.js'
import type { HmValueNews } from './hm-reach-watch.js'

/**
 * A value handler. A `null` value is one that is not known (any more). `origin` says whether the
 * value is a live CCU event or a replay of the cached value (`seed`) — the one fact a decoder needs
 * to know whether it may stamp a CHANGE time (`hm-change-stamp.ts`).
 */
export type HmValueHandler = (event: ValueChangedEvent, origin: HmValueOrigin) => void

/** What a value feed needs to know about the device that mounts it. */
export interface HmValueFeedOptions {
  readonly ctx: DeviceContext
  /** CCU device address — dispatch + event-filter key. */
  readonly address: string
  /** Integration (CCU session) id; undefined resolves no facade. */
  readonly integrationId: string | undefined
  /** The channel the owner commands (undefined for multi/no-channel kinds: the feed then accepts every channel). */
  readonly channel: string | undefined
  /**
   * A (channel, parameter) outside the entity's channels that the owner still reads: the
   * maintenance battery datapoints, a climate's floor-relay `STATE`. Called per event, so
   * the owner may answer from state it sets after the feed is built.
   */
  readonly readsForeignDatapoint: (channel: HmChannel, parameter: string) => boolean
  /**
   * Whether this value tells the state the owner shows; `null` for a parameter that never does.
   * See {@link HmValueFeed.stateUnread}.
   */
  readonly tellsState: (parameter: string, value: HmValue) => boolean | null
}

/** The channels of an entity: all it may read, and the ones its status is taken from. */
interface HmEntityChannels {
  readonly all: readonly string[]
  readonly status: readonly string[]
}

/** A cached value in the shape of a live one. */
function syntheticEvent(
  address: string,
  channel: HmChannel,
  dp: HmDataPoint,
  value: HmValue,
  ts: number,
): ValueChangedEvent {
  return {
    dpId: dp.id,
    device: address,
    channel: channel.address,
    parameter: dp.parameter,
    value,
    prevValue: null,
    ts,
  }
}

/**
 * The value feed of one Homematic entity: facade and device resolution, the
 * `valueChanged` / `valueUnread` / `valueConfirmed` listeners scoped to the entity's channels, the seed replay on
 * `ready` / `CONNECTED`, and the preferred status source. It is mounted by every
 * accessory child (`HmChildDevice`) and, once a container folds into its actuator
 * (planning#1445), by the container itself.
 */
export class HmValueFeed {
  private valueUnsubs: ReadonlyArray<() => void> = []
  private attachedFacade: Homematic | null = null
  /** The values of {@link attachedFacade} were read once, from the device it lists now. */
  private seeded = false
  /** {@link entityChannels} of {@link attachedFacade}, until it lists its devices anew. */
  private knownChannels: HmEntityChannels | null = null
  private seedTriggerUnsubs: ReadonlyArray<() => void> = []
  /** The owner's value handler — replayed over current cached values when the library finishes initial-value seeding (`ready`) or reconnects. */
  private valueHandler: HmValueHandler | null = null

  constructor(private readonly options: HmValueFeedOptions) {}

  /** The live facade for this device's CCU, or null when disconnected. */
  get facade(): Homematic | null {
    return homematicFacades.get(this.options.integrationId)
  }

  /** Resolve this entity's current `HmDevice` snapshot from the facade. */
  resolveHmDevice(): HmDevice | null {
    const facade = this.facade
    if (!facade) return null
    return facade.devices().find((d) => d.address === this.options.address) ?? null
  }

  /** Narrow the optional facade to a present one or throw a clear error. */
  requireFacade(): Homematic {
    const facade = this.facade
    if (!facade) {
      throw new Error(`HmChildDevice: CCU connection unavailable (address=${this.options.address})`)
    }
    return facade
  }

  /**
   * Attach a facade `valueChanged` listener filtered to this entity's device address AND —
   * when it owns one — to its channel. The handler runs only for matching events. With no
   * facade present nothing is attached, and a facade the session dropped is let go: the owner
   * calls {@link reattach} on every state change of the session.
   */
  attach(handle: HmValueHandler): void {
    const { ctx, address, channel } = this.options
    this.valueHandler = handle
    const facade = this.facade
    if (!facade) {
      this.detach()
      return
    }
    // Re-attaching onto the same facade is a no-op; onto a new one (the library connected
    // after a restore) the old listeners go first.
    if (this.attachedFacade === facade) {
      // It listed nothing of the device yet when it was attached: nobody replays those values.
      if (!this.seeded) this.seed()
      return
    }
    this.detach()
    this.attachedFacade = facade
    const accept = (event: ValueChangedEvent, origin: HmValueOrigin): void => {
      if (event.device !== address) return
      if (!this.ownsEventChannel(event)) return
      ctx.logger.debug('Homematic value change accepted', {
        tags: { deviceId: ctx.id },
        meta: { address, channel: event.channel, parameter: event.parameter },
      })
      handle(event, origin)
    }
    this.valueUnsubs = [
      facade.on('valueChanged', (event) => accept(event, 'live')),
      // Kept or not, the value is not known now. `valueChanged` says it of one that was forgotten.
      facade.on('valueUnread', ({ kept, ...point }) => {
        if (kept || point.prevValue === null) accept({ ...point, value: null }, 'live')
      }),
      // Known again and what it was: nothing changed now, so it is replayed like a cached value,
      // and like those never to an owner without a channel (a key press would fire again).
      facade.on('valueConfirmed', (point) => {
        if (channel !== undefined) accept({ ...point, prevValue: point.value }, 'seed')
      }),
    ]
    // The library seeds current values at startup SILENTLY (no `valueChanged`),
    // then publishes `ready`; after a lost link it says CONNECTED once the values were
    // read again. In any other state it holds the old ones. An entity
    // that only listens to `valueChanged` would otherwise show nothing until a
    // value actually CHANGES (e.g. until the operator actuates the cover). So we
    // replay the current cached values through the same handler on `ready` /
    // CONNECTED, plus once immediately in case seeding already completed.
    this.seedTriggerUnsubs = [
      facade.on('deviceAdded', () => this.forgetChannels()),
      facade.on('deviceUpdated', () => this.forgetChannels()),
      // One added at the address later may start with a value nobody tells: it is replayed then.
      facade.on('deviceRemoved', (event) => {
        if (event.device !== address) return
        this.seeded = false
        this.forgetChannels()
      }),
      facade.on('ready', () => {
        this.forgetChannels()
        this.seed()
      }),
      facade.on('connection', ({ state }) => {
        if (state === 'CONNECTED') this.seed()
      }),
    ]
    this.seed()
  }

  /** What is known of a data point now: a value nobody can vouch for is `null` like an unread one. */
  private knownValue(dp: HmDataPoint): HmValue {
    return homematicFacades.isUnconfirmed(this.options.integrationId, dp.id) ? null : dp.value
  }

  /**
   * The library lists the datapoint of the owner's state and none of them tells it: the read
   * failed, or the CCU itself does not know. What the owner still shows is from before.
   */
  stateUnread(device: HmDevice): boolean {
    const { address, channel: owned, tellsState } = this.options
    if (owned === undefined) return false
    const telling = device.channels.flatMap((channel) =>
      channel.dataPoints
        .map((dp) => ({ channel, dp, told: tellsState(dp.parameter, this.knownValue(dp)) }))
        .filter(({ told }) => told !== null),
    )
    if (telling.length === 0) return false
    const accepted = this.ownedChannels()
    const own = telling.filter(
      ({ channel, dp }) =>
        accepted.includes(channel.address) &&
        this.isPreferredSource(syntheticEvent(address, channel, dp, dp.value, 0), device),
    )
    return own.length > 0 && !own.some(({ told }) => told === true)
  }

  /** This news says that the state the owner shows is not known. */
  saysUnknown(news: HmValueNews): boolean {
    return this.options.tellsState(news.parameter, news.value) === false
  }

  private forgetChannels(): void {
    this.knownChannels = null
  }

  /** Unsubscribe every listener, best-effort. */
  detach(): void {
    for (const unsub of [...this.valueUnsubs, ...this.seedTriggerUnsubs]) {
      try {
        unsub()
      } catch {
        // best-effort — device is being torn down regardless
      }
    }
    this.valueUnsubs = []
    this.seedTriggerUnsubs = []
    this.attachedFacade = null
    this.seeded = false
    this.forgetChannels()
  }

  /**
   * Follow the session to the facade it has now: one that arrived after a restore with the CCU
   * away, or one that replaced the first on a change of connection. Its values are read at once.
   */
  reattach(): void {
    if (this.valueHandler !== null) this.attach(this.valueHandler)
  }

  /**
   * Every channel this entity may accept, ASKED OF THE LIBRARY.
   *
   * An HmIP cover reports its position on the SHUTTER_TRANSMITTER channel and
   * is commanded on a SHUTTER_VIRTUAL_RECEIVER, so the command channel alone
   * drops exactly the reports the entity exists to expose — measured: the
   * receiver held 100 % while the slat sat at 47.5 %, and the library's own fix
   * was invisible here because these events never got past the filter.
   *
   * `HmCustomEntity.channels` is the library's answer, so the `-1` offset lives
   * in ONE place (the profile) rather than being re-spelled here. Falls back to
   * the command channel alone when the entity cannot be resolved — a narrower
   * filter is the safe direction: it costs a report, where a wider one lets a
   * sibling relay write this entity's slice.
   */
  private ownedChannels(): readonly string[] {
    const owned = this.options.channel
    if (owned === undefined) return []
    const declared = this.entityChannels()
    return declared.all.length > 0 ? declared.all : [owned]
  }

  /**
   * The entity's channels, split into all-of-them and the STATUS ones.
   *
   * Both are needed and they answer different questions. `all` is what may be
   * accepted at all; `status` is where a parameter must be taken FROM when it
   * exists in both places — `LEVEL` is on an HmIP cover's transmitter AND its
   * virtual receiver, so merely accepting both and letting the last arrival
   * win is a coin toss the receiver keeps winning: 100 % against a slat at
   * 47.5 %. Measured, after widening the filter and before this.
   */
  private entityChannels(): HmEntityChannels {
    // Only the library listened to says when its entities change.
    if (this.attachedFacade === null || this.attachedFacade !== this.facade) {
      return this.readEntityChannels()
    }
    this.knownChannels ??= this.readEntityChannels()
    return this.knownChannels
  }

  private readEntityChannels(): HmEntityChannels {
    const owned = this.options.channel
    const entities = this.facade?.customEntities() ?? []
    const mine = entities.find((e) => e.device === this.options.address && e.channel === owned)
    if (mine === undefined) return { all: [], status: [] }
    const all = 'channels' in mine ? mine.channels : []
    const status = 'statusChannels' in mine ? mine.statusChannels : []
    return { all, status }
  }

  /**
   * Is this (channel, parameter) the one to believe?
   *
   * A parameter carried by a STATUS channel is taken only from there. Anything
   * else passes — a command-only datapoint (`STOP`) has no status twin, and a
   * device with no split has no status channels at all.
   */
  private isPreferredSource(event: ValueChangedEvent, listed?: HmDevice): boolean {
    const { status } = this.entityChannels()
    if (status.length === 0) return true
    if (status.includes(event.channel)) return true
    const device = listed ?? this.resolveHmDevice()
    const onStatus = device?.channels.some(
      (c) =>
        status.includes(c.address) &&
        (c.dataPoints ?? []).some((d) => d.parameter === event.parameter),
    )
    return onStatus !== true
  }

  /** A value change the filter refused — named, per reason, on the record. */
  private logValueDropped(event: ValueChangedEvent, reason: string): void {
    this.options.ctx.logger.debug('Homematic value change dropped', {
      tags: { deviceId: this.options.ctx.id },
      meta: {
        address: this.options.address,
        ownedChannel: this.options.channel,
        channel: event.channel,
        parameter: event.parameter,
        reason,
      },
    })
  }

  private readsForeignEvent(event: ValueChangedEvent): boolean {
    const channel = this.resolveHmDevice()?.channels.find((c) => c.address === event.channel)
    return channel !== undefined && this.options.readsForeignDatapoint(channel, event.parameter)
  }

  /**
   * Whether an inbound value event belongs to THIS entity's channel.
   *
   * One CCU device address can host SEVERAL independent functional entities —
   * an HmIP-BS2 carries two unrelated relays, on `<addr>:4` and `<addr>:8`, and
   * BOTH emit `STATE`. Filtering on the device address alone let either relay's
   * event write the other's slice: actuating one made both report ON while only
   * one was physically on. The seed path (`seed`) has always been channel-scoped;
   * this makes the live path agree with it.
   *
   * Channel-less entities (event-emitter, firmware update) span the whole
   * device by design and accept every channel.
   */
  private ownsEventChannel(event: ValueChangedEvent): boolean {
    const owned = this.options.channel
    if (owned === undefined) return true
    const channel = event.channel
    if (typeof channel === 'string' && channel.length > 0) {
      if (!this.ownedChannels().includes(channel)) {
        if (this.readsForeignEvent(event)) return true
        this.logValueDropped(event, 'foreign-channel')
        return false
      }
      if (!this.isPreferredSource(event)) {
        this.logValueDropped(event, 'not-status-source')
        return false
      }
      return true
    }
    // Unmappable: we cannot tell which entity of a multi-entity device this
    // belongs to, and defaulting to "all channels" is exactly the collapse
    // above. Drop it — loudly, never silently.
    this.options.ctx.logger.warn('Homematic value event without a channel — dropped', {
      tags: { deviceId: this.options.ctx.id },
      meta: {
        address: this.options.address,
        ownedChannel: owned,
        parameter: event.parameter,
      },
    })
    return false
  }

  /**
   * Replay this entity's CURRENT cached datapoint values through the registered
   * value handler. Reads the live `HmDevice` snapshot (the library backfills the
   * seeded values onto its datapoints) and feeds each value on THIS entity's
   * channel as a synthetic change (`null` included: an old number must go),
   * reusing the owner's decoders so the slice reflects reality without waiting
   * for a live change.
   *
   * A replay says what a value is, not when it changed, so it reaches the
   * handler as `origin: 'seed'` and its change time is decided against the last
   * known value (`hm-change-stamp.ts`). `ts` stays the read time: it is
   * the truth for a measurement's `lastFetchedAt`.
   *
   * Channel-less entities (event-emitter, update) are skipped: an event-emitter
   * would otherwise fire a spurious button press from a non-null `PRESS_*`
   * datapoint, and the update child reads firmware live in `getStatus`.
   */
  seed(): void {
    const handle = this.valueHandler
    if (handle === null || this.options.channel === undefined) return
    const device = this.resolveHmDevice()
    if (device === null) return
    this.seeded = true
    const now = Date.now()
    // The SAME channel set the live path accepts. Seeding only the command
    // channel is why a restart left the cover reading its last commanded
    // extreme — 100 % against a CCU that said 47.5 % — until somebody moved it.
    const accepted = this.ownedChannels()
    for (const channel of device.channels) {
      const ownedChannel = accepted.includes(channel.address)
      for (const dp of channel.dataPoints ?? []) {
        if (!ownedChannel && !this.options.readsForeignDatapoint(channel, dp.parameter)) continue
        const value = this.knownValue(dp) ?? null
        const event = syntheticEvent(this.options.address, channel, dp, value, now)
        // Same preference as the live path, or the seed would replay the
        // receiver's LEVEL over the transmitter's and undo itself.
        if (!this.isPreferredSource(event, device)) continue
        handle(event, 'seed')
      }
    }
  }
}
