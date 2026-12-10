/**
 * One attribute of a commissioned node, read off the device on request (planning#1080): the
 * diagnostic counterpart of the network page, which only shows what the mapping decodes.
 *
 * The read reuses the controller's cluster read (`readAttributes`, one `(endpoint, cluster)`
 * wildcard) and picks the attribute out of the answer, so an attribute the cluster does not carry
 * is told apart from a value that is empty. The node is dialled on every call, whatever presence
 * the last reconcile recorded: a battery node with no session is what this is for. Every way the read cannot answer is a typed
 * `ok: false` with its reason; nothing here turns a failure into an empty value.
 */

import { z } from 'zod'
import {
  customAction,
  defineCustomActions,
  meshPageActions,
  type AddonInitResult,
  type IScopedLogger,
  type MeshPageNetwork,
} from '@dominevo/types'
import type {
  MatterAttributeReport,
  MatterNodeSnapshot,
  MatterReadRequest,
} from './matter-controller.js'
import { describeErrorChain } from './matter-error-chain.js'
import { toTransportSafe } from './matter-safe-value.js'

const MatterIdSchema = z.number().int().nonnegative()

export const MatterAttributeReadInputSchema = z.object({
  /** The fabric (broker id), as `meshNetworks` lists it. */
  networkId: z.string().min(1),
  /** The Matter operational node id, as the network page shows it. */
  nodeId: z.string().min(1),
  endpointId: MatterIdSchema,
  /** Decimal Matter cluster id (DoorLock is 257). */
  clusterId: MatterIdSchema,
  /** Decimal attribute id within the cluster. */
  attributeId: MatterIdSchema,
})
export type MatterAttributeReadInput = z.infer<typeof MatterAttributeReadInputSchema>

/** Why a read did not answer a value. */
export const MatterAttributeReadFailureReasonSchema = z.enum([
  'unknown-network',
  'controller-offline',
  'node-not-commissioned',
  'node-offline',
  'unknown-endpoint',
  'unknown-cluster',
  'unknown-attribute',
  'read-failed',
])
export type MatterAttributeReadFailureReason = z.infer<
  typeof MatterAttributeReadFailureReasonSchema
>

export const MatterAttributeReadResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    networkId: z.string(),
    nodeId: z.string(),
    /** The adopted device of the node; `null` = the node is not adopted. */
    deviceId: z.number().nullable(),
    endpointId: z.number(),
    clusterId: z.number(),
    attributeId: z.number(),
    /** The decoded value; a 64-bit integer too large for a number is a decimal string, bytes are hex. */
    value: z.unknown(),
    /** Ms epoch the device answered. */
    readAt: z.number(),
  }),
  z.object({
    ok: z.literal(false),
    reason: MatterAttributeReadFailureReasonSchema,
    message: z.string(),
    /** The ids that DO exist at the level that was not found (endpoints, clusters or attributes). */
    available: z.array(z.number()).optional(),
  }),
])
export type MatterAttributeReadResult = z.infer<typeof MatterAttributeReadResultSchema>

/** The broker's own diagnostic actions, beside the shared network-page ones. */
export const matterDiagnosticActions = defineCustomActions({
  /** Read one endpoint/cluster/attribute off a commissioned node now. */
  matterReadAttribute: customAction(
    MatterAttributeReadInputSchema,
    MatterAttributeReadResultSchema,
    { kind: 'query', auth: 'admin' },
  ),
})

/** Every custom action the Matter addon registers. */
export const matterActions = defineCustomActions({
  ...meshPageActions,
  ...matterDiagnosticActions,
})
export type MatterActions = typeof matterActions

export type MatterAttributeReadHandlers = NonNullable<
  AddonInitResult<typeof matterDiagnosticActions>['actionHandlers']
>

export interface MatterAttributeReadDeps {
  /** The fabrics the addon holds, with whether the controller is up. */
  readonly networks: () => readonly MeshPageNetwork[]
  /** The node as last reconciled, or null when it is not commissioned on that fabric. */
  readonly nodeOf: (brokerId: string, nodeId: string) => MatterNodeSnapshot | null
  /** The controller's cluster read. */
  readonly read: (
    brokerId: string,
    nodeId: string,
    requests: readonly MatterReadRequest[],
  ) => Promise<readonly MatterAttributeReport[]>
  /** The adopted device of a node, for the log tag. */
  readonly deviceIdOf: (nodeId: string) => number | null
  readonly logger: IScopedLogger
  readonly now?: () => number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** A value an HTTP answer can carry: bytes as hex, 64-bit integers as `toTransportSafe` leaves them. */
function toDiagnosticValue(value: unknown): unknown {
  if (value instanceof Uint8Array) return Buffer.from(value).toString('hex')
  if (Array.isArray(value)) return value.map(toDiagnosticValue)
  if (!isRecord(value)) return toTransportSafe(value)
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return value
  const out: Record<string, unknown> = {}
  for (const [key, inner] of Object.entries(value)) out[key] = toDiagnosticValue(inner)
  return out
}

/** The matter.js errors that mean the peer did not answer, wherever they sit in the cause chain. */
const UNREACHABLE_ERROR_NAMES: ReadonlySet<string> = new Set([
  'PeerUnreachableError',
  'TransientPeerCommunicationError',
  'NoResponseTimeoutError',
  'RetransmissionLimitReachedError',
])

const MAX_CAUSE_DEPTH = 5

/** Whether a failed read failed because the node could not be reached. */
function isUnreachable(err: unknown): boolean {
  let current: unknown = err
  for (let depth = 0; current instanceof Error && depth <= MAX_CAUSE_DEPTH; depth += 1) {
    if (UNREACHABLE_ERROR_NAMES.has(current.name)) return true
    current = current.cause
  }
  return false
}

function ascending(ids: readonly number[]): number[] {
  return [...new Set(ids)].sort((a, b) => a - b)
}

export function buildMatterAttributeReadHandlers(
  deps: MatterAttributeReadDeps,
): MatterAttributeReadHandlers {
  const now = deps.now ?? Date.now

  const readOne = async (input: MatterAttributeReadInput): Promise<MatterAttributeReadResult> => {
    const { networkId, nodeId, endpointId, clusterId, attributeId } = input
    const deviceId = deps.deviceIdOf(nodeId)
    const tags = deviceId === null ? { brokerId: networkId } : { brokerId: networkId, deviceId }
    const address = { nodeId, endpointId, clusterId, attributeId }

    const refuse = (
      reason: MatterAttributeReadFailureReason,
      message: string,
      available?: readonly number[],
    ): MatterAttributeReadResult => {
      deps.logger.warn('Matter: attribute read refused', {
        tags,
        meta: { ...address, reason, message },
      })
      return {
        ok: false,
        reason,
        message,
        ...(available !== undefined ? { available: ascending(available) } : {}),
      }
    }

    const network = deps.networks().find((n) => n.id === networkId)
    if (network === undefined) {
      return refuse('unknown-network', `${networkId} is not a Matter network of this hub`)
    }
    if (!network.connected) {
      return refuse('controller-offline', `the controller of ${networkId} is not running`)
    }
    const node = deps.nodeOf(networkId, nodeId)
    if (node === null) {
      return refuse('node-not-commissioned', `node ${nodeId} is not commissioned on ${networkId}`)
    }
    const endpoint = node.endpoints.find((e) => e.endpointId === endpointId)
    if (endpoint === undefined) {
      return refuse(
        'unknown-endpoint',
        `node ${nodeId} has no endpoint ${endpointId}`,
        node.endpoints.map((e) => e.endpointId),
      )
    }
    if (!endpoint.clusterIds.includes(clusterId)) {
      return refuse(
        'unknown-cluster',
        `endpoint ${endpointId} of node ${nodeId} does not serve cluster ${clusterId}`,
        endpoint.clusterIds,
      )
    }

    let reports: readonly MatterAttributeReport[]
    try {
      reports = await deps.read(networkId, nodeId, [{ endpointId, clusterId }])
    } catch (err: unknown) {
      const cause = describeErrorChain(err)
      return isUnreachable(err)
        ? refuse('node-offline', `node ${nodeId} could not be reached: ${cause}`)
        : refuse('read-failed', `the read of node ${nodeId} failed: ${cause}`)
    }
    const inCluster = reports.filter(
      (r) => r.endpointId === endpointId && r.clusterId === clusterId,
    )
    const hit = inCluster.find((r) => r.attributeId === attributeId)
    if (hit === undefined) {
      return refuse(
        'unknown-attribute',
        `cluster ${clusterId} on endpoint ${endpointId} of node ${nodeId} did not report attribute ${attributeId}`,
        inCluster.map((r) => r.attributeId),
      )
    }

    deps.logger.info('Matter: attribute read', { tags, meta: address })
    return {
      ok: true,
      networkId,
      nodeId,
      deviceId,
      endpointId,
      clusterId,
      attributeId,
      value: toDiagnosticValue(hit.value),
      readAt: now(),
    }
  }

  return { matterReadAttribute: readOne }
}
