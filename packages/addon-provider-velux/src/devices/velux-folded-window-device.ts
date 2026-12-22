import type { AccessoryChildSpec, ContainerFoldDeclaration } from '@dominevo/types'
import { VeluxCoverDevice } from './velux-cover-device.js'
import { VELUX_WINDOW_FOLD, veluxWindowChildrenOf } from './velux-window-device.js'

/**
 * A Velux window container that folded into its cover (planning#1458): ONE cover device on the
 * container's own row, keeping its id and stable id. It is the cover class itself, so every
 * command, the position slice and the features are the cover's, and its rain sensor stays its
 * child. Built from the persisted node identity alone, so a restore needs no gateway answer and no
 * readable stored fold.
 */
export class VeluxFoldedWindowDevice extends VeluxCoverDevice {
  /** The fold it IS: constant, so a meta read that failed cannot change the device. */
  override getContainerFold(): ContainerFoldDeclaration | null {
    return VELUX_WINDOW_FOLD
  }

  /** Everything but the cover the device absorbed: the rain sensor. */
  override getAccessoryChildren(): readonly AccessoryChildSpec[] {
    return veluxWindowChildrenOf({
      config: this.config.values,
      name: this.name,
      deviceId: this.id,
    }).filter((spec) => spec.stableIdSuffix !== VELUX_WINDOW_FOLD.primaryChildKey)
  }
}
