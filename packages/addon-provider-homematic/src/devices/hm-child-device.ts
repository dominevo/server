import {
  BaseDevice,
  type DeviceContext,
  type DeviceFeature,
  type DeviceStatus,
} from '@dominevo/types'
import type { HmChannel, HmDevice, Homematic } from 'nodehomematic'
import { z } from 'zod'
import { readReachability } from '../homematic-diagnostics-mapping.js'
import { homematicFacades } from '../homematic-facade-resolver.js'
import { isBatteryDatapoint } from './hm-battery.js'
import { migrateBatteryConfig } from './hm-battery-migration.js'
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
    })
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

  /**
   * A child restored after the CCU connected missed the sweep of that connection
   * (`setIntegrationDevicesOnline`): it takes its word here.
   */
  override async onActivate(): Promise<void> {
    await super.onActivate()
    if (this.integrationId === undefined) return
    const session = homematicFacades.getSession(this.integrationId)
    if (session?.getInfo().status === 'connected') this.markOnline(true)
  }

  /**
   * The connection of the CCU does not confirm a device the CCU itself says is out of reach: the
   * online a child is seeded with then stays `unknown`.
   */
  override markOnline(online: boolean): void {
    if (online && this.isSeededOnline() && this.isOutOfReach()) {
      this.ctx.logger.info('homematic child: online not confirmed, the CCU cannot reach it', {
        tags: { deviceId: this.id },
        meta: { address: this.address },
      })
      return
    }
    super.markOnline(online)
  }

  private isSeededOnline(): boolean {
    const status = this.runtimeState.getCapState<DeviceStatus>('device-status')
    return status?.online === true && status.unknown === true
  }

  private isOutOfReach(): boolean {
    const device = this.resolveHmDevice()
    return device !== null && readReachability(device)?.unreach === true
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
   * A (channel, parameter) outside the entity's channels that this child still
   * reads. Default: none. A climate child reads the `STATE` of the device's
   * floor-heating relay channel (the heat demand); every other parameter of
   * that channel stays foreign.
   */
  protected readsForeignDatapoint(channel: HmChannel, parameter: string): boolean {
    return this.readsMaintenanceBattery && isBatteryDatapoint(channel, parameter)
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
    this.batteryWatchUnsub?.()
    this.batteryWatchUnsub = null
    this.feed.detach()
  }
}
