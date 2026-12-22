import type { AccessoryChildSpec, ContainerFoldDeclaration } from '@dominevo/types'
import { VeluxCoverDevice } from './velux-cover-device.js'
import { veluxWindowChildrenOf } from './velux-window-device.js'

/**
 * A Velux window container that folded into its cover (planning#1458): ONE cover device on the
 * container's own row, keeping its id and stable id. It is the cover class itself, so every
 * command, the position slice and the features are the cover's, and its rain sensor stays its
 * child. Built from the stored fold and the persisted node identity alone, so a restore needs no
 * gateway answer.
 */
export class VeluxFoldedWindowDevice extends VeluxCoverDevice {
  /** Frozen once applied: the stored declaration, never a fresh one. */
  override getContainerFold(): ContainerFoldDeclaration | null {
    const stored = this.ctx.deviceMeta.fold
    return stored === undefined
      ? null
      : { type: stored.type, primaryChildKey: stored.primaryChildKey }
  }

  /** Everything but the cover the device absorbed: the rain sensor. */
  override getAccessoryChildren(): readonly AccessoryChildSpec[] {
    const fold = this.ctx.deviceMeta.fold
    if (fold === undefined) return []
    return veluxWindowChildrenOf({
      config: this.config.values,
      name: this.name,
      deviceId: this.id,
    }).filter((spec) => spec.stableIdSuffix !== fold.primaryChildKey)
  }
}
