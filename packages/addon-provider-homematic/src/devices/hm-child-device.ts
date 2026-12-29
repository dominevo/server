import { BaseDevice, type DeviceContext, type DeviceFeature } from '@dominevo/types'
import type { HmChannel, HmDevice, Homematic, HmValue } from 'nodehomematic'
import { z } from 'zod'
import { homematicFacades } from '../homematic-facade-resolver.js'
import { isBatteryDatapoint } from './hm-battery.js'
import { migrateBatteryConfig } from './hm-battery-migration.js'
import { HmReachWatch } from './hm-reach-watch.js'
import { HmValueFeed, type HmValueHandler } from './hm-value-feed.js'

/**
 * Persisted config every Homematic accessory CHILD carries. `address` is the
 * CCU device address (the dispatch key the child uses to resolve its live
 * `HmDevice` from the facade and to filter inbound `valueChanged` events to
 * its own device). `channel` is the channel the child owns (cap routing).
 *
 * Subclasses extend this with their own fields (`kind`, `capabilities`,
 * `role`, `unit`, `sourceParams`, …) via `hmChildSchema.extend({...})`.
 */
export const hmChildSchema = z.object({
  address: z.string().min(1).describe('CCU device address'),
  integrationId: z
    .string()
    .optional()
    .describe('Integration (CCU session) the child belongs to; stamped by its Container'),
  /** Channel address this child owns (e.g. `0001D3C99AB001:4`). Optional for
   *  children that span multiple channels (event-emitter) or none (update). */
  channel: z.string().optional(),
})

export type HmChildConfig = z.infer<typeof hmChildSchema>

/**
 * Shared base for every Homematic accessory child (actuator / sensor / event /
 * diagnostic / update). Holds the address + integrationId + channel resolved from
 * config and the facade-resolution seam lifted VERBATIM from the (legacy) flat
 * `HomematicDevice`. Concrete subclasses register their cap(s) and (where
 * relevant) attach a `valueChanged` listener filtered by device address.
 *
 * Children are spawned by `HmContainerDevice.getAccessoryChildren()` via the
 * kernel accessory-spawn path; their cap registration + session wiring happen in
 * `onActivate` (mirrors `HaBaseChildDevice`) so `registerNativeCap` lands AFTER
 * the device is registered with the kernel.
 */
export abstract class HmChildDevice<
  S extends z.ZodObject<z.core.$ZodLooseShape>,
> extends BaseDevice<S> {
  readonly features: readonly DeviceFeature[] = []

  /** CCU device address — dispatch + event-filter key. */
  protected readonly address: string

  /** Integration (CCU session) id; undefined resolves no facade. */
  protected readonly integrationId: string | undefined

  /** Channel address this child owns (undefined for multi/no-channel kinds). */
  protected readonly channel: string | undefined

  /** The facade/device resolution and the channel-scoped value listener (shared with a folded container). */
  protected readonly feed: HmValueFeed

  private readonly reach: HmReachWatch

  /** Unsubscribe of {@link followLibrary} from the state changes of the session. */
  private libraryUnsub: (() => void) | null = null

  protected constructor(ctx: DeviceContext, schema: S) {
    const persisted = (ctx.persistedConfig ?? {}) as Partial<HmChildConfig>
    const address = persisted.address
    if (typeof address !== 'string' || address.length === 0) {
      throw new Error(`HmChildDevice: missing address in persisted config (id=${ctx.id})`)
    }
    super(ctx, schema, { type: ctx.deviceMeta.type })
    this.address = address
    this.integrationId =
      typeof persisted.integrationId === 'string' && persisted.integrationId.length > 0
        ? persisted.integrationId
        : undefined
    if (this.integrationId === undefined) {
      this.ctx.logger.warn(
        'homematic child: no integrationId in the persisted config, it cannot reach a CCU (remove and re-adopt the device)',
        { tags: { deviceId: this.id }, meta: { address } },
      )
    }
    this.channel = typeof persisted.channel === 'string' ? persisted.channel : undefined
    this.feed = new HmValueFeed({
      ctx: this.ctx,
      address: this.address,
      integrationId: this.integrationId,
      channel: this.channel,
      readsForeignDatapoint: (channel, parameter) => this.readsForeignDatapoint(channel, parameter),
      tellsState: (parameter, value) => this.tellsState(parameter, value),
    })
    this.reach = new HmReachWatch(this, this.address, this.integrationId, undefined, () =>
      this.feed.stateUnread(),
    )
    // From the constructor on: the library may arrive before the kernel activates the child.
    if (this.integrationId !== undefined) {
      this.libraryUnsub = homematicFacades.onSnapshot(this.integrationId, () =>
        this.followLibrary(),
      )
    }
    void this.updateSourceInfo({ id: this.address, system: 'homematic' })
  }

  /** The live facade for this device's CCU, or null when disconnected. */
  protected get facade(): Homematic | null {
    return this.feed.facade
  }

  /** Resolve this child's current `HmDevice` snapshot from the facade. */
  protected resolveHmDevice(): HmDevice | null {
    return this.feed.resolveHmDevice()
  }

  /** Narrow the optional facade to a present one or throw a clear error. */
  protected requireFacade(): Homematic {
    return this.feed.requireFacade()
  }

  /** From here on the child follows the CCU connection and the reachability of its device. */
  override async onActivate(): Promise<void> {
    await super.onActivate()
    this.reach.start()
  }

  /**
   * An "online" holds only for a device the CCU can reach ({@link HmReachWatch}), and is said only
   * after the values were read from the library that proves it: whoever asks first, a state from
   * before an outage never reads as fresh.
   */
  override markOnline(online: boolean): void {
    if (online) this.followLibrary()
    const answers = online ? this.reach.verdict() : false
    if (answers !== null) super.markOnline(answers)
  }

  /** Reject an operation the underlying HmIP hardware does not support. */
  protected unsupported(surface: string): never {
    throw new Error(`HmChildDevice: ${surface} not supported (address=${this.address})`)
  }

  /**
   * Attach a facade `valueChanged` listener filtered to this child's device
   * address AND — when the child owns one — to its channel. The
   * subclass-supplied `handle` runs only for matching events.
   */
  protected attachValueChangedListener(handle: HmValueHandler): void {
    this.feed.attach(handle)
  }

  /**
   * The session changed state: listen on the library it runs now. A child outlives a library (the
   * CCU was away at the restore, the connection changed) and would otherwise keep an old value
   * while it reads online (planning#1718). A no-op on the library already listened to.
   */
  protected followLibrary(): void {
    this.feed.reattach()
  }

  /**
   * A (channel, parameter) outside the entity's channels that this child still
   * reads. Default: none. A climate child reads the `STATE` of the device's
   * floor-heating relay channel (the heat demand); every other parameter of
   * that channel stays foreign.
   */
  protected readsForeignDatapoint(channel: HmChannel, parameter: string): boolean {
    return this.readsMaintenanceBattery && isBatteryDatapoint(channel, parameter)
  }

  /** Whether a value tells the state this child shows; `null` for any other parameter. */
  protected tellsState(_parameter: string, _value: HmValue): boolean | null {
    return null
  }

  /**
   * Set by a child that hosts the `battery` cap: it then also reads LOW_BAT /
   * OPERATING_VOLTAGE from the device's MAINTENANCE channel (channel 0),
   * which no functional entity owns.
   */
  protected readsMaintenanceBattery = false

  /** Unsubscribe of the standalone battery-config watch. */
  private batteryWatchUnsub: (() => void) | null = null

  /**
   * A STANDALONE entity (no container to re-derive it) adopted before the
   * battery cap existed keeps `capabilities` without `battery`. Once the CCU
   * lists the device, re-apply the derived capabilities; the kernel rebuilds
   * this instance, whose constructor then registers the cap. Accessory children
   * are migrated by their container instead.
   */
  protected watchBatteryConfig(): void {
    const persisted = this.ctx.persistedConfig ?? {}
    const key = persisted['hmEntityKey']
    if (this.ctx.parentDeviceId !== null || typeof key !== 'string') return
    if (this.integrationId === undefined) return
    const run = (): void => {
      void this.migrateStandaloneBattery(key).catch((err: unknown) => {
        this.ctx.logger.warn('Homematic battery config migration failed', {
          tags: { deviceId: this.id },
          meta: { address: this.address, error: err instanceof Error ? err.message : String(err) },
        })
      })
    }
    this.batteryWatchUnsub = homematicFacades.onSnapshot(this.integrationId, run)
    run()
  }

  private async migrateStandaloneBattery(key: string): Promise<void> {
    const hmDevice = this.resolveHmDevice()
    if (hmDevice === null) return
    const custom =
      this.facade?.customEntities().filter((entity) => entity.device === this.address) ?? []
    const changed = await migrateBatteryConfig({
      devices: this.ctx.devices,
      logger: this.ctx.logger,
      hmDevice,
      customEntities: custom,
      deviceId: this.id,
      specKey: key,
    })
    if (changed) this.batteryWatchUnsub?.()
  }

  override async removeDevice(): Promise<void> {
    this.reach.stop()
    this.libraryUnsub?.()
    this.libraryUnsub = null
    this.batteryWatchUnsub?.()
    this.batteryWatchUnsub = null
    this.feed.detach()
  }
}
