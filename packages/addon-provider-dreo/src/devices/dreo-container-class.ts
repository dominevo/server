import type { DeviceConstructor, DeviceContext, IDevice } from '@dominevo/types'
import { classifyDreoModel } from '../dreo-domain-mapping.js'
import { DreoContainerDevice } from './dreo-container-device.js'
import { DreoFoldedFanDevice } from './dreo-folded-fan-device.js'

function modelOf(config: Record<string, unknown> | undefined): string {
  const model = config?.['model']
  return typeof model === 'string' ? model : ''
}

/**
 * The class a Dreo row of the CONTAINER type is built with, decided from the STORED fold and the persisted
 * model only (planning#1458): a restore, a reload after the fold applied and a config rebuild
 * all reach the same answer without a cloud call. A fold the stored record says was applied
 * builds the folded fan; anything else, an unreadable stored fold included, is the container, which
 * keeps the row's type. A row already of the fan type never reaches this class: the addon's
 * `deviceClassForRow` builds the folded fan from the row alone.
 *
 * A JS constructor that returns an object replaces the `new` result, so `new DreoContainerClass(ctx)`
 * yields a real device. TS types the `new` as the shim's own (member-less) instance, so the export
 * carries one documented `DeviceConstructor<IDevice>` boundary cast, as `hmChildDeviceClass` does.
 */
// Must be a `new`-able class to satisfy the kernel's `DeviceConstructor` contract; the constructor
// returns a different concrete instance, which a plain function cannot.
// oxlint-disable-next-line typescript/no-extraneous-class -- intentional dispatch shim, see above
class DreoContainerDispatcher {
  constructor(ctx: DeviceContext) {
    const folded =
      ctx.deviceMeta.fold?.appliedAt !== undefined &&
      classifyDreoModel(modelOf(ctx.persistedConfig)) === 'fan'
    return folded ? new DreoFoldedFanDevice(ctx) : new DreoContainerDevice(ctx)
  }
}

/** The documented boundary-cast export used as the container class of the provider. */
export const dreoContainerClass = DreoContainerDispatcher as DeviceConstructor<IDevice>
