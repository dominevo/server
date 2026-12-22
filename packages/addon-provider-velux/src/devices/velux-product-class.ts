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
 * The class a Velux cover-or-window row is built with, decided from the STORED fold alone
 * (planning#1458). A window that folded into its cover is stored as a cover under the container's
 * own stable id, which a plain cover has too, so neither the type nor the id tells them apart: the
 * stored fold does. A restore, a reload after the fold applied and a config rebuild all reach the
 * same answer without a gateway call. An unfolded row is a window container or a cover by its type.
 *
 * A JS constructor that returns an object replaces the `new` result, so `new VeluxProductClass(ctx)`
 * yields a real device. TS types the `new` as the shim's own (member-less) instance, so the export
 * carries one documented `DeviceConstructor<IDevice>` boundary cast, as `hmChildDeviceClass` does.
 */
// Must be a `new`-able class to satisfy the kernel's `DeviceConstructor` contract; the constructor
// returns a different concrete instance, which a plain function cannot.
// oxlint-disable-next-line typescript/no-extraneous-class -- intentional dispatch shim, see above
class VeluxProductDispatcher {
  constructor(ctx: DeviceContext) {
    if (ctx.deviceMeta.fold?.appliedAt !== undefined) return new VeluxFoldedWindowDevice(ctx)
    return ctx.deviceMeta.type === DeviceType.Container
      ? new VeluxWindowDevice(ctx)
      : new VeluxCoverDevice(ctx)
  }
}

/** The documented boundary-cast export used for the container and the cover type of the provider. */
export const veluxProductClass = VeluxProductDispatcher as DeviceConstructor<IDevice>
