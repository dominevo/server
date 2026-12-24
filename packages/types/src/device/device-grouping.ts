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

import {
  CONTAINER_PRIMARY_CHILD_RULES,
  primaryChildPreferenceOf,
  resolveContainerPrimaryChild,
  type ContainerChildRef,
} from './container-primary-child.js'
import { DeviceType } from './device-type.js'

/** Anything that knows its device type. */
export interface HasDeviceType {
  readonly type: string
}

/** A device type, plus the hub's derived answer to "has a function cap" when it is known. */
export interface PickableSource extends HasDeviceType {
  /** `DeviceInfo.hasFunctionCap`: absent = unknown, never `false` (D315). */
  readonly hasFunctionCap?: boolean | undefined
  /** `DeviceInfo.probed`: a `false` cap flag counts only once the probe finished. */
  readonly probed?: boolean | undefined
}

/**
 * Caps that describe the device rather than act on it: a container carries
 * them next to its children and they never make it a thing to pick.
 *
 * Every other capability counts as a function, the status, probe and ops caps
 * every device carries included: on a real fleet `hasFunctionCap` is `true`
 * for every probed device. A container is therefore decided by its type
 * (`isPickable`), never by this list.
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

/** The slice of a parent the stand-in rule reads. */
export interface StandInParent {
  readonly type?: string | null | undefined
  readonly stableId?: string | undefined
  readonly name?: string | undefined
  /** The operator's stored pick. Read only while the parent is a structural container. */
  readonly primaryChildEntityId?: string | null | undefined
  /** The provider's declared preference. Read only while the parent is a structural container. */
  readonly primaryChildPreference?: readonly string[] | null | undefined
}

/**
 * The child a parent is DRAWN and OPERATED as, or `null` when the parent is itself
 * (planning#1524). The one rule for every surface that shows one row per device (a tile, a
 * name, a suggestion): only a structural container stands in with a child. Any other type is
 * the device, whatever children it lists and whatever pick or preference it still carries
 * from when it was a container: a device that absorbed its actuator (a fold) no longer has
 * that actuator among its children, so the best remaining child would be an accessory.
 *
 * Deliberately not derived from `hasFunctionCap`: every device carries caps outside
 * `DIAGNOSTIC_CAPS` (status, probe, ops), so the flag is `true` for a container too.
 */
export function resolveStandInChild(
  parent: StandInParent,
  children: readonly ContainerChildRef[],
): ContainerChildRef | null {
  if (!isStructuralContainerType(parent.type)) return null
  return resolveContainerPrimaryChild(
    children,
    parent.primaryChildEntityId,
    parent.name,
    parent.type ?? undefined,
    primaryChildPreferenceOf(parent),
  )
}

/** What a parent carries that names a child to stand in with. */
export type StandInSource = 'pick' | 'preference'

/**
 * The stand-in sources a parent still carries although the rule above does not read them: an
 * operator pick or a declared preference on a device that is not a structural container. Empty
 * for a container (both are read) and for a device that carries neither. For a diagnostic line
 * only: nothing decides on it.
 */
export function standInSourcesIgnored(parent: StandInParent): readonly StandInSource[] {
  if (isStructuralContainerType(parent.type)) return []
  const pick = parent.primaryChildEntityId
  const preference = parent.primaryChildPreference
  const pickLeft: readonly StandInSource[] =
    pick !== null && pick !== undefined && pick !== '' ? ['pick'] : []
  const preferenceLeft: readonly StandInSource[] =
    preference !== null && preference !== undefined && preference.length > 0 ? ['preference'] : []
  return [...pickLeft, ...preferenceLeft]
}

/** The slice of a device the room-passing rule reads. */
export interface PassesRoomSource extends HasDeviceType {
  readonly foldedChildKeys?: readonly string[] | null | undefined
}

/**
 * The device hands its room to the devices it parents (D252/D329, D352): a
 * structural container, or a device that absorbed a container's child through a
 * fold (planning#1204) and so keeps the siblings it had as a container, such as
 * the battery. Deliberately NOT "has children": a camera has children and must
 * not pass its room to them (they are linked to it structurally, and the room
 * on their own column would make them companions of every camera in the room).
 */
export function passesRoomToChildren(meta: PassesRoomSource | null | undefined): boolean {
  if (meta === null || meta === undefined) return false
  return isStructuralContainer(meta) || (meta.foldedChildKeys?.length ?? 0) > 0
}

/** Whether any of the caps is a function (not a diagnostic one). */
export function hasFunctionCap(caps: readonly string[]): boolean {
  return caps.some((cap) => !DIAGNOSTIC_CAPS.has(cap))
}

/**
 * `hasFunctionCap === false` counts only for a device whose probe has
 * finished: a worker still registering may have registered only part of its
 * caps, and a partial set reads as diagnostic-only. Before that the flag is
 * unknown (D315) and the type answer stands. Every pick decision goes through
 * this one rule (`isPickable` applies it).
 */
export function settledHasFunctionCap(device: {
  readonly hasFunctionCap?: boolean | undefined
  readonly probed?: boolean | undefined
}): boolean | undefined {
  if (device.hasFunctionCap === false && device.probed !== true) return undefined
  return device.hasFunctionCap
}

/**
 * Whether an operator picks this device as a target (a link, a slot, a flow
 * step).
 *
 * A structural container is never a pick, whatever caps it carries (D356,
 * planning#1526): its children are picked in its place. The type decides it,
 * not `hasFunctionCap`, because every device carries caps outside
 * `DIAGNOSTIC_CAPS` (status, probe, ops) and the flag reads `true` for a
 * container too.
 *
 * Any other device is judged by its capabilities (planning#1204): the hub
 * reports `hasFunctionCap` per device and a settled `false` (its only caps are
 * diagnostic) is not a pick. `undefined` is UNKNOWN, never "has none" (D315):
 * no native cap has registered yet, and the device stays pickable, so one
 * whose caps have not loaded is never hidden.
 */
export function isPickable(meta: PickableSource | null | undefined): boolean {
  if (meta === null || meta === undefined) return false
  if (isStructuralContainerType(meta.type)) return false
  return settledHasFunctionCap(meta) ?? true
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

/** The device types whose children are real, individually-operable devices of their own. */
const PARENT_AS_OWNER_TYPES: ReadonlySet<string> = new Set(['nvr'])

/** The type's children are real, individually-operable devices of their own (an NVR). */
function isParentAsOwnerType(type: string): boolean {
  return PARENT_AS_OWNER_TYPES.has(type.toLowerCase())
}

/** The slice of a device row the nesting rule reads. */
export interface NestableDevice {
  readonly id: number
  readonly type: string
  readonly role?: string | null | undefined
  readonly parentDeviceId?: number | null | undefined
}

/**
 * Whether `child` is listed UNDER `parent` instead of in the main device list
 * (planning#1361). The one rule, for the admin Devices table and the device
 * tiles of the Watch alike: a device nests under the parent it names, except
 * a child without a role of an NVR, which is a primary row of its own (its
 * cameras are operated individually). A role always nests. Whether the parent
 * is in the list at all is the caller's: a child whose parent is absent stays
 * a row of its own.
 */
export function isNestedUnderParent(child: NestableDevice, parent: HasDeviceType): boolean {
  if (child.parentDeviceId === null || child.parentDeviceId === undefined) return false
  const hasRole = child.role !== null && child.role !== undefined
  return hasRole || !isParentAsOwnerType(parent.type)
}
