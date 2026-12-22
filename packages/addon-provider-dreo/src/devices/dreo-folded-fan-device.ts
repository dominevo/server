import {
  type AccessoryChildSpec,
  type ContainerFoldDeclaration,
  type DeviceContext,
  DeviceFeature,
  resyncCapability,
  resyncThroughAdoption,
} from '@dominevo/types'
import { dreoIdentifiers } from '../dreo-identifiers.js'
import { DREO_FAN_FOLD, remainingAccessoryChildren } from '../dreo-fold.js'
import { DREO_FAN_FEATURES, DreoFanDevice } from './dreo-fan-device.js'
import { dreoAccessorySpecsOf } from './dreo-container-device.js'

/**
 * A Dreo container that folded into its fan (planning#1458): ONE device of the fan type that
 * keeps the container's id and stable id. It is the fan child's class (the same caps, status,
 * commands and live listeners) on the container's own row, plus what only the container did:
 * the re-sync binding, the cloud device identifier and the offline sweep's `online`. It is built
 * from the persisted config alone (the row's type says it is folded), so a restore needs neither a
 * cloud answer nor a readable meta.
 */
export class DreoFoldedFanDevice extends DreoFanDevice {
  override readonly features: readonly DeviceFeature[] = [
    ...DREO_FAN_FEATURES,
    DeviceFeature.Resyncable,
  ]

  constructor(ctx: DeviceContext) {
    super(ctx, DREO_FAN_FOLD.type)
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

  /** The fold it IS: constant, so a meta read that failed cannot change the device. */
  override getContainerFold(): ContainerFoldDeclaration | null {
    return DREO_FAN_FOLD
  }

  /** Whatever else the container carried stays a child of the folded device. */
  override getAccessoryChildren(): readonly AccessoryChildSpec[] {
    return remainingAccessoryChildren(
      dreoAccessorySpecsOf({
        config: this.config.values,
        name: this.name,
        deviceId: this.id,
      }),
      DREO_FAN_FOLD.primaryChildKey,
    )
  }
}
