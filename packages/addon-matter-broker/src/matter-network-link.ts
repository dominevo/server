/**
 * The `network-link` slice of one Matter node, derived from the SAME cached
 * facts the `device-mesh` view reads (no extra radio traffic: a battery node is
 * never read unasked, its figures are whatever its subscription delivered).
 *
 *   - Wi-Fi: `rssi` from the WiFi diagnostics, `signal` from it;
 *   - Thread end device: the link to its parent — the neighbour entry with the best
 *     LQI — gives `lqi` / `rssi`, and the parent's Dominevo device id when that
 *     neighbour is a node this fabric commissioned (else `null`: not known, D393);
 *   - Thread router: no parent of its own, `parentDeviceId: null`, no figures;
 *   - Ethernet: the medium only; a node never read: `unknown`.
 */
import {
  signalPercentFromLqi,
  signalPercentFromRssi,
  type NetworkLinkStatus,
} from '@dominevo/types'
import type { MeshNodeInput } from './matter-mesh-topology.js'

interface ParentLink {
  readonly deviceId: number | null
  readonly lqi: number | null
  readonly rssi: number | null
}

/** The commissioned node a Thread extended address belongs to, as a device id. */
function deviceIdOfExt(nodes: readonly MeshNodeInput[], extAddress: string): number | null {
  for (const node of nodes) {
    if (node.facts.thread?.ownExtAddress === extAddress) return node.deviceId
  }
  return null
}

/** An end device's parent: its neighbour with the best LQI. `null` = no neighbour table read. */
function parentOf(node: MeshNodeInput, nodes: readonly MeshNodeInput[]): ParentLink | null {
  let best: ParentLink | null = null
  let bestLqi = -1
  for (const n of node.facts.thread?.neighbors ?? []) {
    if (n.lqi === null || n.lqi <= bestLqi) continue
    bestLqi = n.lqi
    best = {
      deviceId: deviceIdOfExt(nodes, n.extAddress),
      lqi: n.lqi,
      rssi: n.averageRssi ?? n.lastRssi,
    }
  }
  return best
}

function validLqi(lqi: number | null): number | null {
  return lqi === null || !Number.isInteger(lqi) || lqi < 0 || lqi > 255 ? null : lqi
}

/** `null` when the node is not among `nodes`. */
export function networkLinkOfNode(
  nodes: readonly MeshNodeInput[],
  nodeId: string,
  now: number,
): NetworkLinkStatus | null {
  const node = nodes.find((n) => n.nodeId === nodeId)
  if (node === undefined) return null
  const { transport, wifi, role } = node.facts
  if (transport === 'wifi') {
    const rssi = wifi?.rssi ?? null
    return {
      type: 'wifi',
      signal: signalPercentFromRssi(rssi ?? undefined),
      ...(rssi === null ? {} : { rssi }),
      lastUpdated: now,
    }
  }
  if (transport === 'ethernet') return { type: 'ethernet', signal: null, lastUpdated: now }
  if (transport === 'thread') {
    const isLeaf = role === 'end-device' || role === 'sleepy-end-device'
    const parent = isLeaf ? parentOf(node, nodes) : null
    const lqi = validLqi(parent?.lqi ?? null)
    return {
      type: 'thread',
      signal: signalPercentFromLqi(lqi),
      lqi,
      ...(parent === null || parent.rssi === null ? {} : { rssi: parent.rssi }),
      parentDeviceId: parent?.deviceId ?? null,
      lastUpdated: now,
    }
  }
  return { type: 'unknown', signal: null, lastUpdated: now }
}

/** Two slices say the same thing (the clock aside). */
export function sameNetworkLink(a: NetworkLinkStatus | null, b: NetworkLinkStatus): boolean {
  if (a === null) return false
  return JSON.stringify({ ...a, lastUpdated: 0 }) === JSON.stringify({ ...b, lastUpdated: 0 })
}
