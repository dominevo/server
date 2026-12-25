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
 */
import type { IntegrationInstance, IntegrationInstanceDescription } from '@dominevo/types'

export type DeviceKindShape = 'direct' | 'connection'

export interface DeviceKind {
  readonly id: string
  readonly shape: DeviceKindShape
  /** The addon keeps this one integration itself; the operator cannot make another. */
  readonly addonDefault: boolean
}

/** The kinds that bring devices. Empty: the addon declares its devices have no integration. */
export function deviceKindsOf(description: IntegrationInstanceDescription): readonly DeviceKind[] {
  const direct = description.discovery?.mode === 'lan' || description.instanceMode === 'single'
  return description.kinds
    .filter((kind) => (kind.role ?? description.role) === 'devices')
    .map((kind) => ({
      id: kind.id,
      shape: direct && !(kind.canTest ?? description.canTest) ? 'direct' : 'connection',
      addonDefault: kind.creatable === false,
    }))
}

/** The kind of the default integration the hub creates, or null when only a connection will do. */
export function defaultKindOf(kinds: readonly DeviceKind[]): DeviceKind | null {
  const direct = kinds.filter((kind) => kind.shape === 'direct')
  return direct.find((kind) => kind.addonDefault) ?? direct[0] ?? null
}

/**
 * Does this instance hold devices the addon reaches by itself? An addon with both shapes may list
 * its default integration under the connection kind until it read which one it is, but it says the
 * instance adds devices by scanning, and a connection never does.
 */
export function isDirectInstance(
  kinds: readonly DeviceKind[],
  instance: Pick<IntegrationInstance, 'kind' | 'addDevice'> | undefined,
): boolean {
  if (kinds.every((kind) => kind.shape === 'direct')) return true
  if (instance === undefined) return false
  const kind = kinds.find((k) => k.id === instance.kind)
  return kind?.shape === 'direct' || (hasDirect(kinds) && instance.addDevice === 'scan')
}

function hasDirect(kinds: readonly DeviceKind[]): boolean {
  return kinds.some((kind) => kind.shape === 'direct')
}
