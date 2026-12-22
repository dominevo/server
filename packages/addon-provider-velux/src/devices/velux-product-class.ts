import {
  DeviceType,
  type DeviceConstructor,
  type DeviceContext,
  type IDevice,
} from '@dominevo/types'
import { VeluxCoverDevice } from './velux-cover-device.js'
import { VeluxFoldedWindowDevice } from './velux-folded-window-device.js'
import { VeluxWindowDevice } from './velux-window-device.js'

/**
 * The kernel builds a device with a PLACEHOLDER meta (type generic, no fold) when its meta read
 * did not answer, a starved hub at boot. A persisted row never has that type, so it names the
 * failed read; what the row IS must then come from the row, never from the placeholder.
 */
function metaUnreadable(ctx: DeviceContext): boolean {
  return ctx.deviceMeta.type === DeviceType.Generic
}

/**
 * The class a Velux row of the CONTAINER type is built with (planning#1458). The row decides: it
 * is the window container, or the folded window once the stored fold says it folded and the type
 * has not followed yet. A meta that did not answer builds the window container, which keeps the
 * row's type.
 *
 * A JS constructor that returns an object replaces the `new` result, so `new veluxWindowRowClass(ctx)`
 * yields a real device. TS types the `new` as the shim's own (member-less) instance, so each export
 * carries one documented `DeviceConstructor<IDevice>` boundary cast, as `hmChildDeviceClass` does.
 */
// Must be a `new`-able class to satisfy the kernel's `DeviceConstructor` contract; the constructor
// returns a different concrete instance, which a plain function cannot.
// oxlint-disable-next-line typescript/no-extraneous-class -- intentional dispatch shim, see above
class VeluxWindowRowDispatcher {
  constructor(ctx: DeviceContext) {
    if (ctx.deviceMeta.fold?.appliedAt !== undefined) return new VeluxFoldedWindowDevice(ctx)
    return new VeluxWindowDevice(ctx)
  }
}

/**
 * The class a Velux row of the COVER type is built with. A window that folded into its cover is
 * stored as a cover under the container's own stable id, which a plain cover has too, so neither
 * the type nor the id tells them apart: only the stored fold does. Without a readable meta the
 * answer is unknown, and a guess would build a plain cover over a folded window (its rain sensor
 * orphaned for good): the build is refused, and the base provider's restore retry (D347: the kernel
 * re-reads the meta on every attempt, at 10 s, 30 s and 90 s) builds it once the meta answers.
 * After those three rounds the device stays failed, visibly, until the provider restarts: the
 * same policy as every other device whose build is refused.
 */
// oxlint-disable-next-line typescript/no-extraneous-class -- intentional dispatch shim, see above
class VeluxCoverRowDispatcher {
  constructor(ctx: DeviceContext) {
    if (ctx.deviceMeta.fold?.appliedAt !== undefined) return new VeluxFoldedWindowDevice(ctx)
    if (metaUnreadable(ctx)) {
      throw new Error(
        `Velux cover "${ctx.stableId}": its meta did not load, so a plain cover cannot be told ` +
          'from a folded window; not built, the restore retries',
      )
    }
    return new VeluxCoverDevice(ctx)
  }
}

/** The documented boundary-cast exports used for the container and the cover type of the provider. */
export const veluxWindowRowClass = VeluxWindowRowDispatcher as DeviceConstructor<IDevice>
export const veluxCoverRowClass = VeluxCoverRowDispatcher as DeviceConstructor<IDevice>
