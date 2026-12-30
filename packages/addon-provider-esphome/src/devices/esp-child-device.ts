import { BaseDevice, type DeviceContext, type DeviceFeature } from '@dominevo/types'
import type { EspState } from '../esphome-link.js'
import { espChildSchema, type EspChildConfig } from './esp-child-config.js'
import { EspEntityFeed, type EspStateOrigin } from './esp-entity-feed.js'

/**
 * Shared base of the ESPHome accessory children: one entity (or the few, for a
 * power meter) of the board, followed through {@link EspEntityFeed}.
 */
export abstract class EspChildDevice extends BaseDevice<typeof espChildSchema> {
  readonly features: readonly DeviceFeature[]

  protected readonly child: EspChildConfig
  protected readonly feed: EspEntityFeed

  protected constructor(ctx: DeviceContext) {
    const parsed = espChildSchema.parse(ctx.persistedConfig ?? {})
    super(ctx, espChildSchema, { type: ctx.deviceMeta.type })
    this.child = parsed
    this.features = this.declaredFeatures(parsed)
    this.feed = new EspEntityFeed({
      ctx,
      deviceId: this.id,
      brokerId: parsed.brokerId,
      ownedEntityIds: () => this.ownedEntityIds(),
      applyState: (state, origin) => this.applyState(state, origin),
      markOnline: () => this.markOnline(true),
    })
  }

  /** The features this child declares, from its own persisted config; none by default. */
  protected declaredFeatures(_child: EspChildConfig): readonly DeviceFeature[] {
    return []
  }

  /** Entity ids whose state this child decodes. */
  protected abstract ownedEntityIds(): readonly string[]

  /** Decode one state of an owned entity into the cap slice. */
  protected abstract applyState(state: EspState, origin: EspStateOrigin): void

  /** Subscribe to the board. Call once, at the end of the subclass constructor. */
  protected attach(): void {
    this.feed.attach()
  }

  override async removeDevice(): Promise<void> {
    this.feed.detach()
  }
}
