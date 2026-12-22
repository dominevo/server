import { type AccessoryChildSpec, type ContainerFoldDeclaration, DeviceType } from '@dominevo/types'
import { classifyDreoModel } from './dreo-domain-mapping.js'

/**
 * The fold a Dreo container declares (planning#1458), decided from the model it persists and
 * nothing else: a cloud answer, or its absence, never folds and never unfolds a device. A fan
 * has exactly one primary actuator, the fan child (its accessory key is the kind); the other
 * families keep their container, and so does a model the addon does not support.
 */
export function dreoFoldOf(model: string): ContainerFoldDeclaration | null {
  return classifyDreoModel(model) === 'fan' ? DREO_FAN_FOLD : null
}

/**
 * The one fold a Dreo container has. The folded fan declares it from here, not from the stored
 * record: a meta read that did not answer must not change what an already folded device is.
 */
export const DREO_FAN_FOLD: ContainerFoldDeclaration = {
  type: DeviceType.Fan,
  primaryChildKey: 'fan',
}

/**
 * The stable-id shapes of Dreo rows (`generateStableId` in the addon):
 *
 *   container         dreo:<integration>:<cloud device id>
 *   accessory child   dreo:<integration>:<cloud device id>-<kind>
 *
 * A container folded into its fan is stored with the fan's type, which is also the type of the
 * accessory child of a container that has not folded: the shape of the id tells them apart.
 */
const CONTAINER_ID = /^dreo:[^:]+:[^:]+$/
const CHILD_KIND_SUFFIX = /-(?:fan|purifier|heater|humidifier)$/

export function isDreoContainerStableId(stableId: string): boolean {
  return CONTAINER_ID.test(stableId) && !CHILD_KIND_SUFFIX.test(stableId)
}

/** The accessory children a folded device still has: everything but the child it absorbed. */
export function remainingAccessoryChildren(
  specs: readonly AccessoryChildSpec[],
  primaryChildKey: string,
): readonly AccessoryChildSpec[] {
  return specs.filter((spec) => spec.stableIdSuffix !== primaryChildKey)
}
