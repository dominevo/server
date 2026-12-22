import {
  type AccessoryChildSpec,
  type ContainerFoldDeclaration,
  type DeviceContext,
  DeviceFeature,
  resyncCapability,
  resyncThroughAdoption,
} from '@dominevo/types'
import { dreoIdentifiers } from '../dreo-identifiers.js'
import { remainingAccessoryChildren } from '../dreo-fold.js'
import { DREO_FAN_FEATURES, DreoFanDevice } from './dreo-fan-device.js'
import { dreoAccessorySpecsOf } from './dreo-container-device.js'

/**
 * A Dreo container that folded into its fan (planning#1458): ONE device of the fan type that
 * keeps the container's id and stable id. It is the fan child's class (the same caps, status,
 * commands and live listeners) on the container's own row, plus what only the container did:
 * the re-sync binding, the cloud device identifier and the offline sweep's `online`. It is built
 * from the stored fold and the persisted config alone, so a restore needs no cloud answer.
 */
export class DreoFoldedFanDevice extends DreoFanDevice {
  override readonly features: readonly DeviceFeature[] = [
    ...DREO_FAN_FEATURES,
    DeviceFeature.Resyncable,
  ]

  constructor(ctx: DeviceContext) {
    super(ctx)
    // Re-sync with the source (#459, Q6): this binding is what makes Resyncable true.
    this.ctx.registerNativeCap(
      resyncCapability,
      resyncThroughAdoption(this.ctx.api.deviceManager, this.id),
    )
    // The container's online follows whether the live handle is present, not a constant.
    this.online = this.resolveHandle() !== null
  }

  override async onActivate(): Promise<void> {
    await super.onActivate()
    const declaration = dreoIdentifiers(this.dreoDeviceId)
    if (declaration !== null) {
      void this.declareIdentifiers(declaration.identifiers, { unread: declaration.unread })
    }
  }

  /** Frozen once applied: the stored declaration, never a fresh one. */
  override getContainerFold(): ContainerFoldDeclaration | null {
    const stored = this.ctx.deviceMeta.fold
    return stored === undefined
      ? null
      : { type: stored.type, primaryChildKey: stored.primaryChildKey }
  }

  /** Whatever else the container carried stays a child of the folded device. */
  override getAccessoryChildren(): readonly AccessoryChildSpec[] {
    const fold = this.ctx.deviceMeta.fold
    if (fold === undefined) return []
    return remainingAccessoryChildren(
      dreoAccessorySpecsOf({
        config: this.config.values,
        name: this.name,
        deviceId: this.id,
      }),
      fold.primaryChildKey,
    )
  }
}
