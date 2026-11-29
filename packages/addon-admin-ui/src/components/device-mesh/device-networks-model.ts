/**
 * Pure model of the Device networks page: which provider owns each network, the provider pills,
 * and which provider is open. A network belongs to the addon that owns the device it was read
 * through (`MeshNetwork.rootDeviceId`).
 */
import { networkHasDevice, type MeshNetwork } from '@dominevo/ui-library'
import type { InstancePill } from '../instances/instances-model'

export interface ProviderNetworks {
  readonly addonId: string
  readonly networks: readonly MeshNetwork[]
}

/** Networks grouped by owning addon, in the order the first network of each appeared. */
export function groupByProvider(
  networks: readonly MeshNetwork[],
  addonOf: ReadonlyMap<number, string>,
): readonly ProviderNetworks[] {
  const order: string[] = []
  const by = new Map<string, MeshNetwork[]>()
  for (const network of networks) {
    const addonId = addonOf.get(network.rootDeviceId)
    if (addonId === undefined) continue
    const held = by.get(addonId)
    if (held === undefined) {
      order.push(addonId)
      by.set(addonId, [network])
    } else held.push(network)
  }
  return order.map((addonId) => ({ addonId, networks: by.get(addonId) ?? [] }))
}

export function providerPillsOf(
  groups: readonly ProviderNetworks[],
  names: ReadonlyMap<string, string>,
): readonly InstancePill[] {
  return groups.map((g) => ({
    addonId: g.addonId,
    name: names.get(g.addonId) ?? g.addonId,
    count: g.networks.length,
    health: g.networks.some((n) => n.topology === null) ? 'error' : 'ok',
  }))
}

/**
 * The provider whose body is shown: the one asked for in the URL, else the one holding the
 * focused node, else the first. `null` only when there is no provider at all.
 */
export function selectedProvider(
  groups: readonly ProviderNetworks[],
  requested: string | null,
  focusedDeviceId: number | null,
): string | null {
  if (requested !== null && groups.some((g) => g.addonId === requested)) return requested
  if (focusedDeviceId !== null) {
    const holder = groups.find((g) => g.networks.some((n) => networkHasDevice(n, focusedDeviceId)))
    if (holder !== undefined) return holder.addonId
  }
  return groups[0]?.addonId ?? null
}
