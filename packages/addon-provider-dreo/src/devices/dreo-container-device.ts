import { z } from 'zod'
import {
  BaseDevice,
  DeviceFeature,
  DeviceType,
  type AccessoryChildSpec,
  type ContainerFoldDeclaration,
  type DeviceContext,
  resyncCapability,
  resyncThroughAdoption,
} from '@dominevo/types'
import { dreoConnections } from '../dreo-gateway.js'
import { classifyDreoModel, deviceTypeForKind } from '../dreo-domain-mapping.js'
import { dreoFoldOf } from '../dreo-fold.js'
import { dreoChildFactory } from './dreo-child-class-factory.js'
import { dreoIdentifiers } from '../dreo-identifiers.js'

/**
 * Persisted config for a Dreo Container (the parent of one cloud device).
 * `dreoDeviceId` resolves the live handle from the connection resolver;
 * `brokerId` selects the account; `model` classifies the single accessory
 * child; `integrationId` is stamped onto the child; `system`/`name` are
 * provenance.
 */
export const dreoContainerSchema = z.object({
  dreoDeviceId: z.string().min(1).describe('Dreo cloud device id'),
  brokerId: z.string().min(1).describe('Integration id (persisted under the legacy name brokerId)'),
  model: z.string().min(1).describe('Dreo cloud model string'),
  integrationId: z.string().optional(),
  system: z.literal('dreo').optional(),
  name: z.string().optional(),
})

export type DreoContainerConfig = z.infer<typeof dreoContainerSchema>

/**
 * Parent Container device for a single Dreo cloud device. Owns no control caps
 * itself (true of this unfolded class only: a fan family container that folded is the
 * `DreoFoldedFanDevice`, which IS the fan and carries its caps) — it declares
 * `getAccessoryChildren()` so the kernel auto-spawns the
 * single typed accessory child (fan / purifier / heater / humidifier) and
 * reconciles it across reboots. Mirrors `DreameContainerDevice`.
 *
 * The Container fans out to exactly ONE accessory child today (one cloud device =
 * one appliance). The container→children cascade is kept (rather than a flat
 * top-level device) for parity with the other provider addons and to leave room
 * for future sub-accessories.
 */
export class DreoContainerDevice extends BaseDevice<typeof dreoContainerSchema> {
  readonly features: readonly DeviceFeature[] = [DeviceFeature.Resyncable]

  private readonly dreoDeviceId: string
  private readonly brokerId: string
  private readonly model: string

  constructor(ctx: DeviceContext) {
    const cfg = dreoContainerSchema.parse(ctx.persistedConfig ?? {})
    super(ctx, dreoContainerSchema, { type: DeviceType.Container })
    // Re-sync with the source (#459, Q6): this binding is what makes Resyncable true.
    this.ctx.registerNativeCap(
      resyncCapability,
      resyncThroughAdoption(this.ctx.api.deviceManager, this.id),
    )
    this.dreoDeviceId = cfg.dreoDeviceId
    this.brokerId = cfg.brokerId
    this.model = cfg.model
    // online derives from whether the live handle is currently present.
    this.online = dreoConnections.getDevice(this.brokerId, this.dreoDeviceId) !== null
    void this.updateSourceInfo({ id: this.dreoDeviceId, system: 'dreo' })
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    void this.declareVendorIdentity()
  }

  /** Declare the cloud device id as a `vendor-uid` (D1059). */
  private async declareVendorIdentity(): Promise<void> {
    const declaration = dreoIdentifiers(this.dreoDeviceId)
    if (declaration === null) return
    await this.declareIdentifiers(declaration.identifiers, { unread: declaration.unread })
  }

  /** The fold this container declares: from the persisted model, frozen once applied (planning#1458). */
  override getContainerFold(): ContainerFoldDeclaration | null {
    const stored = this.ctx.deviceMeta.fold
    if (stored?.appliedAt !== undefined) {
      return { type: stored.type, primaryChildKey: stored.primaryChildKey }
    }
    return dreoFoldOf(this.model)
  }

  override getAccessoryChildren(): readonly AccessoryChildSpec[] {
    const specs = dreoAccessorySpecsOf({
      config: this.config.values,
      name: this.name,
      deviceId: this.id,
    })
    if (specs.length === 0) {
      this.ctx.logger.warn('DreoContainerDevice: unsupported model; no children', {
        tags: { deviceId: this.id },
        meta: { model: this.model, dreoDeviceId: this.dreoDeviceId },
      })
    }
    return specs
  }
}

/** What the accessory specs of a Dreo cloud device are built from. */
export interface DreoAccessorySource {
  readonly config: Pick<DreoContainerConfig, 'dreoDeviceId' | 'brokerId' | 'integrationId'> & {
    readonly model?: string | undefined
  }
  readonly name: string
  readonly deviceId: number
}

/**
 * The accessory children of one Dreo cloud device: the single typed child its model classifies
 * to (none for an unsupported model). One cloud device is one appliance today; the list shape
 * leaves room for sub-accessories, which a folded device keeps as its children.
 */
export function dreoAccessorySpecsOf(source: DreoAccessorySource): readonly AccessoryChildSpec[] {
  const { config, name, deviceId } = source
  const model = config.model ?? ''
  const kind = classifyDreoModel(model)
  if (kind === 'unsupported') return []
  const meta: AccessoryChildSpec['meta'] = {
    type: deviceTypeForKind(kind),
    name,
    linkDeviceId: deviceId,
    ...(config.integrationId !== undefined ? { integrationId: config.integrationId } : {}),
  }
  const childConfig: Record<string, unknown> = {
    dreoDeviceId: config.dreoDeviceId,
    brokerId: config.brokerId,
    model,
    system: 'dreo',
    ...(config.integrationId !== undefined ? { integrationId: config.integrationId } : {}),
  }
  return [
    {
      // Suffix the child stableId by kind so it is deterministic + collision-free.
      stableIdSuffix: kind,
      meta,
      config: childConfig,
      factory: dreoChildFactory,
    },
  ]
}
