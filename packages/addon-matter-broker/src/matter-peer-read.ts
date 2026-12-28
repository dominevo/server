/**
 * One explicit attribute read on a commissioned matter.js client node:
 * `interaction.read(Read({ attributes: [...attributes] }))`, the on-demand counterpart of the
 * sustained subscription in `matter-peer-subscribe.ts`. Each `(endpoint,
 * cluster)` request is a wildcard on the attribute, so one round trip returns a
 * whole cluster; a cluster the endpoint does not serve simply returns nothing.
 */

import { Read, type ClientRead } from '@matter/protocol'
import { ClusterId, EndpointNumber } from '@matter/main'
import type { MatterAttributeReport } from './matter-controller.js'
import {
  collectAttributeReports,
  type MatterAttributePath,
  materialiseAnswer,
} from './matter-subscription.js'

/** One `(endpoint, cluster)` to read in full. */
export interface PeerReadRequest {
  readonly endpointId: number
  readonly clusterId: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * Read the requested clusters off a peer. Throws when the peer has no
 * `interaction.read` or the read fails (timeout, peer asleep): the caller
 * decides what a failed read means; this never turns one into an empty answer.
 */
export async function readPeerAttributes(
  peer: unknown,
  nodeId: string,
  requests: readonly PeerReadRequest[],
): Promise<MatterAttributeReport[]> {
  return readWith(
    peer,
    nodeId,
    requests.map((r) => ({
      endpointId: EndpointNumber(r.endpointId),
      clusterId: ClusterId(r.clusterId),
    })),
    true,
  )
}

/**
 * The wildcard read a subscription bootstraps with: every attribute of the node. It stays
 * version-filtered: the cache already holds a cluster the device left out as unchanged, and a
 * full resend is costly on Thread and battery nodes. No consumer treats an omitted cluster as
 * missing: `onReport` applies the values it is given, and `onAnswered` then takes the rest from
 * what matter.js holds.
 */
export async function readAllPeerAttributes(
  peer: unknown,
  nodeId: string,
  onRefused?: (path: MatterAttributePath) => void,
): Promise<MatterAttributeReport[]> {
  return readWith(peer, nodeId, [{}], false, onRefused)
}

async function readWith(
  peer: unknown,
  nodeId: string,
  attributes: ReadonlyArray<{ endpointId?: EndpointNumber; clusterId?: ClusterId }>,
  includeKnownVersions: boolean,
  onRefused?: (path: MatterAttributePath) => void,
): Promise<MatterAttributeReport[]> {
  if (!isRecord(peer)) throw new Error('matter-broker: peer is not readable')
  const interaction = peer['interaction']
  if (!isRecord(interaction) || typeof interaction['read'] !== 'function') {
    throw new Error('matter-broker: peer has no attribute read')
  }
  // matter.js injects the cached data versions into a read, and the device then leaves out
  // every cluster whose version matches: an unchanged attribute would look absent. An
  // explicit attribute read exists to see the attribute, so it asks for the cluster in full.
  const request: ClientRead = { ...Read({ attributes: [...attributes] }), includeKnownVersions }
  const result: unknown = Reflect.apply(interaction['read'], interaction, [request])
  const records = await materialiseAnswer(nodeId, result, onRefused)
  const reports = await collectAttributeReports(nodeId, records)
  return reports.map((report) => ({ ...report, origin: 'read' }))
}
