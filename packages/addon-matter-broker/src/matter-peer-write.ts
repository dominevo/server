/**
 * One explicit attribute write on a commissioned matter.js client node:
 * `interaction.write(Write(...))`, the write counterpart of `matter-peer-read.ts`. Only the
 * DoorLock settings are written today, addressed by matter.js attribute name so the value is
 * encoded by the cluster's own type (no hand-rolled TLV).
 */

import { Write } from '@matter/protocol'
import { EndpointNumber } from '@matter/main'
import { DoorLock } from '@matter/main/clusters/door-lock'
import type { MatterAttributeWrite } from './matter-controller.js'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** The IM status code of "success"; a write whose answer carries any other is a refusal. */
const STATUS_SUCCESS = 0

/**
 * Write the attribute. Throws when the peer has no `interaction.write`, the exchange fails
 * (timeout, peer asleep) or the node answers a status other than success: the caller never
 * sees a refused write as saved.
 */
export async function writePeerAttribute(
  peer: unknown,
  write: MatterAttributeWrite,
): Promise<void> {
  if (!isRecord(peer)) throw new Error('matter-broker: peer is not writable')
  const interaction = peer['interaction']
  if (!isRecord(interaction) || typeof interaction['write'] !== 'function') {
    throw new Error('matter-broker: peer has no attribute write')
  }
  const request = Write(
    Write.Attribute({
      endpoint: EndpointNumber(write.endpointId),
      cluster: DoorLock.Cluster,
      attributes: write.attributeName,
      value: write.value,
    }),
  )
  const answer: unknown = await Promise.resolve(
    Reflect.apply(interaction['write'], interaction, [request]),
  )
  const statuses = Array.isArray(answer) ? answer : []
  for (const entry of statuses) {
    if (!isRecord(entry)) continue
    const status = entry['status']
    if (typeof status === 'number' && status !== STATUS_SUCCESS) {
      throw new Error(
        `matter-broker: node ${write.nodeId} refused the write of ${write.attributeName} (status ${status})`,
      )
    }
  }
}
