/**
 * What a device IS to everything that groups, picks or records: one
 * definition, for every consumer.
 *
 * About 90 files used to test `type === DeviceType.Container`, each with its
 * own variant (some also counted the types that declare a primary child, some
 * did not). The variants were not wrong — they answered different questions —
 * but nothing named the question. Each question has a predicate here; a site
 * asks the question it means. `scripts/check-no-raw-container-type.ts` keeps a
 * new raw comparison out.
 *
 * The predicates keep today's answers exactly. They are the seam a later
 * change (a provider that stops creating `DeviceType.Container`) will move,
 * in one place.
 */

import { CONTAINER_PRIMARY_CHILD_RULES } from './container-primary-child.js'
import { DeviceType } from './device-type.js'

/** Anything that knows its device type. */
export interface HasDeviceType {
  readonly type: string
}

/** A device type, plus the capability names it carries when the caller has them. */
export interface PickableSource extends HasDeviceType {
  readonly caps?: readonly string[] | null | undefined
}

/**
 * Caps that describe the device rather than act on it: a container carries
 * them next to its children and they never make it a thing to pick.
 *
 * Every other capability counts as a function. A cap a container carries and
 * that is not listed here would make it pickable — list it.
 */
export const DIAGNOSTIC_CAPS: ReadonlySet<string> = new Set([
  'battery',
  'network-link',
  'resync',
  'device-admin-link',
  'live-view-link',
])

/** Exactly `DeviceType.Container`: the structural parent, nothing that merely behaves like one. */
export function isStructuralContainerType(type: string | null | undefined): boolean {
  return type === DeviceType.Container
}

/** A type that names its own primary child (heat pump, vehicle, personal device). */
export function declaresPrimaryChildType(type: string): boolean {
  return CONTAINER_PRIMARY_CHILD_RULES.some((rule) => rule.deviceType === type)
}

/** A container, or a device type that names its own primary child. */
export function isGroupingDeviceType(type: string): boolean {
  return isStructuralContainerType(type) || declaresPrimaryChildType(type)
}

/** The device groups children: a container or a type that declares a primary child. */
export function isGroupingDevice(meta: HasDeviceType | null | undefined): boolean {
  return meta !== null && meta !== undefined && isGroupingDeviceType(meta.type)
}

/** The device is exactly a structural container (not a declared grouping type). */
export function isStructuralContainer(meta: HasDeviceType | null | undefined): boolean {
  return meta !== null && meta !== undefined && isStructuralContainerType(meta.type)
}

/** Whether any of the caps is a function (not a diagnostic one). */
export function hasFunctionCap(caps: readonly string[]): boolean {
  return caps.some((cap) => !DIAGNOSTIC_CAPS.has(cap))
}

/**
 * Whether an operator picks this device as a target (a link, a slot, a flow
 * step). Derived from capabilities (planning#1204): a device whose ONLY caps
 * are diagnostic (`DIAGNOSTIC_CAPS`) is not a pick; one function cap is enough.
 *
 * The cap list must be COMPLETE. A caller that holds only the caps it asked
 * about (a per-cap registry index) must not pass them: a partial list reads as
 * "diagnostic only".
 *
 * A cap list that is missing, null or empty is UNKNOWN, never "has none"
 * (D315): the answer then falls back to the type's, which is the old one — a
 * container is picked through its children, everything else is pickable. So a
 * list that has not loaded yet never hides a device; the only device it can
 * leave unpicked is a container whose function cap has not been read.
 */
export function isPickable(meta: PickableSource | null | undefined): boolean {
  if (meta === null || meta === undefined) return false
  if (meta.caps !== null && meta.caps !== undefined && meta.caps.length > 0) {
    return hasFunctionCap(meta.caps)
  }
  return !isStructuralContainerType(meta.type)
}

/**
 * The device keeps a history of its own state worth recording (D850) and
 * registers state transitions: a container is a place, not something that
 * changes state. Container only: a declared grouping type (a heat pump) DOES
 * have state of its own.
 */
export function hasOwnStateType(type: string): boolean {
  return !isStructuralContainerType(type)
}

/**
 * The container id a log line or a cascade reports for a device: the device
 * itself when it is a structural container, else its parent.
 */
export function containerIdOf(
  meta: HasDeviceType | null | undefined,
  id: number,
  parentDeviceId: number | null | undefined,
): number | null {
  return parentDeviceId ?? (isStructuralContainer(meta) ? id : null)
}
