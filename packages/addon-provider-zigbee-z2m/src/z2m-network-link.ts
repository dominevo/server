/**
 * The `network-link` slice of one Zigbee device, from what the server already told us: the
 * device's own last `linkquality` and the last held network map. Nothing here queries the
 * radio — Zigbee2MQTT's scan never wakes an end device, and neither does this.
 *
 * `parentDeviceId` is the Dominevo device the node reaches the network THROUGH. The map is a set of
 * LQI-table links `source = neighbour, target = the node that listed it`, each with a
 * `relationship` (the neighbour's relation to the lister: 0 parent, 1 child). So X's parent is:
 *   - `target` of a link whose `source` is X with relationship 1 (the lister has X as a child), or
 *   - `source` of a link whose `target` is X with relationship 0 (X listed its parent).
 * The best LQI wins. The coordinator is bound to the integration's Gateway device, so a node
 * under the coordinator names the Gateway. No relationship data, or a parent that is no device we
 * hold: `null` (not known, D393), never 0.
 */
import { signalPercentFromLqi, type NetworkLinkStatus } from '@dominevo/types'
import { endpointsOf, linkQualityOf, type MeshInputs } from './z2m-mesh.js'

interface ParentCandidate {
  readonly ieee: string
  readonly lqi: number
}

function parentIeeeOf(ieee: string, input: Pick<MeshInputs, 'held'>): string | null {
  let best: ParentCandidate | null = null
  for (const link of input.held?.map.value.links ?? []) {
    const ends = endpointsOf(link)
    if (ends === null) continue
    const lqi = link.linkquality ?? link.lqi ?? 0
    let candidate: string | null = null
    if (link.relationship === 1 && ends.from === ieee) candidate = ends.to
    else if (link.relationship === 0 && ends.to === ieee) candidate = ends.from
    if (candidate === null || candidate === ieee) continue
    if (best === null || lqi > best.lqi) best = { ieee: candidate, lqi }
  }
  return best?.ieee ?? null
}

function validLqi(value: number | null): number | null {
  return value !== null && Number.isInteger(value) && value >= 0 && value <= 255 ? value : null
}

export function networkLinkOfZigbee(
  ieee: string,
  input: Pick<MeshInputs, 'held' | 'stateOf' | 'deviceIdOf'>,
  now: number,
): NetworkLinkStatus {
  const lqi = validLqi(linkQualityOf(input.stateOf(ieee)))
  const parent = parentIeeeOf(ieee, input)
  return {
    type: 'zigbee',
    signal: signalPercentFromLqi(lqi),
    lqi,
    parentDeviceId: parent === null ? null : input.deviceIdOf(parent),
    lastUpdated: now,
  }
}

/** Two slices say the same thing (the clock aside). */
export function sameNetworkLink(a: NetworkLinkStatus | null, b: NetworkLinkStatus): boolean {
  if (a === null) return false
  return JSON.stringify({ ...a, lastUpdated: 0 }) === JSON.stringify({ ...b, lastUpdated: 0 })
}
