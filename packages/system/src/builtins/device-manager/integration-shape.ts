/**
 * What an addon's integrations are FOR its devices, read from what every published addon already
 * answers on `integration-instances.describe()` (D1256).
 *
 *  - `direct`: the addon reaches each device by itself (a camera, a cast target). One default
 *    integration holds them all, and it needs nothing from the operator.
 *  - `connection`: the integration IS a connection (an account, a gateway, a broker) that brings
 *    its devices. Only the operator can make one, and a device belongs to the one it came from.
 *
 * The signal: a kind is `direct` when it has no connection to test AND the addon finds its devices
 * on the network or can hold only one integration. "No test" alone is not enough: a broker-backed
 * addon may leave its test to the broker; such an addon holds several and discovers nothing.
 * A kind that declares `addDevice` is taken at its word.
 */
import type {
  IntegrationInstance,
  IntegrationInstanceDescription,
  IntegrationInstanceKind,
} from '@dominevo/types'

export type DeviceKindShape = 'direct' | 'connection'

export interface DeviceKind {
  readonly id: string
  readonly shape: DeviceKindShape
  /** The addon keeps this one integration itself; the operator cannot make another. */
  readonly addonDefault: boolean
}

function shapeOfKind(kind: IntegrationInstanceKind, inferredDirect: boolean): DeviceKindShape {
  const direct = kind.addDevice === undefined ? inferredDirect : kind.addDevice !== 'children'
  return direct ? 'direct' : 'connection'
}

/** The kinds that bring devices. Empty: the addon declares its devices have no integration. */
export function deviceKindsOf(description: IntegrationInstanceDescription): readonly DeviceKind[] {
  const direct = description.discovery?.mode === 'lan' || description.instanceMode === 'single'
  return description.kinds
    .filter((kind) => (kind.role ?? description.role) === 'devices')
    .map((kind) => ({
      id: kind.id,
      shape: shapeOfKind(kind, direct && !(kind.canTest ?? description.canTest)),
      addonDefault: kind.creatable === false,
    }))
}

/** The kind of the default integration the hub creates, or null when only a connection will do. */
export function defaultKindOf(kinds: readonly DeviceKind[]): DeviceKind | null {
  const direct = kinds.filter((kind) => kind.shape === 'direct')
  return direct.find((kind) => kind.addonDefault) ?? direct[0] ?? null
}

/** What ONE instance is; `unknown` when the addon has not read it yet, which is neither. */
export type InstanceShape = DeviceKindShape | 'unknown'

/**
 * Does this instance hold devices the addon reaches by itself? In an addon with both shapes only
 * the instance's own kind says so. An addon that has not read the instance yet lists it under a
 * kind that may be wrong: a recorder taken for the single cameras would own a camera, and deleting
 * the recorder would delete it. Such a row is `unknown`: marked `kindUnread`, or, from an addon
 * published before that field, a connection that offers a scan.
 */
export function shapeOfInstance(
  kinds: readonly DeviceKind[],
  instance: Pick<IntegrationInstance, 'kind' | 'kindUnread' | 'addDevice'> | undefined,
): InstanceShape {
  if (kinds.every((kind) => kind.shape === 'direct')) return 'direct'
  if (instance === undefined) return 'connection'
  if (instance.kindUnread === true) return 'unknown'
  const shape = kinds.find((kind) => kind.id === instance.kind)?.shape ?? 'connection'
  const mixed = kinds.some((kind) => kind.shape === 'direct')
  return shape === 'connection' && mixed && instance.addDevice === 'scan' ? 'unknown' : shape
}
