/**
 * NodeDevicePoolLedger — what the LAST device read of each node said about its
 * default pool, kept where the read is stored.
 *
 * Two answers come from the one read, so placement and the attach refusal
 * cannot disagree:
 *
 *  - `isDefaultPoolExcluded` — the node's selected engine is a device the
 *    election excluded (non-functional, or switched off by the operator).
 *  - `hasNoServableDevice` — that, AND nothing at all is eligible: every camera
 *    the node is handed is refused at attach, so placement skips the node
 *    (planning#1435). `defaultPoolExcluded` alone is not enough: with another
 *    device eligible the node still serves.
 *
 * An empty probe (the node is unreachable, or has not answered yet) is
 * `noteUnread`: it clears the previous answer — an unanswered read is unknown,
 * never "no device" (D393). A read that THROWS reaches neither method, so the
 * previous verdict stands: a failed read changes nothing (D49), in either
 * direction. A node never read is not excluded.
 */
import type { InferenceDeviceEligibility } from './inference-device-model.js'
import { isDefaultPoolExcluded } from './inference-device-model.js'
import type { NodeInferenceUsabilityMirror } from './node-inference-usability-mirror.js'

interface PoolRead {
  readonly poolExcluded: boolean
  readonly nothingEligible: boolean
}

export class NodeDevicePoolLedger {
  private readonly reads = new Map<string, PoolRead>()

  noteRead(
    nodeId: string,
    eligibility: InferenceDeviceEligibility,
    defaultKey: string | null,
  ): void {
    this.reads.set(nodeId, {
      poolExcluded: isDefaultPoolExcluded(eligibility, defaultKey),
      nothingEligible: Object.keys(eligibility.eligible).length === 0,
    })
  }

  /** The read answered nothing usable (unreachable, not yet answered): claim nothing. */
  noteUnread(nodeId: string): void {
    this.reads.delete(nodeId)
  }

  forget(nodeId: string): void {
    this.reads.delete(nodeId)
  }

  isDefaultPoolExcluded(nodeId: string): boolean {
    return this.reads.get(nodeId)?.poolExcluded === true
  }

  /** Nodes currently judged to have no servable device (sorted) — what the background refresher re-reads. */
  noServableNodeIds(): readonly string[] {
    return [...this.reads.keys()].filter((id) => this.hasNoServableDevice(id)).toSorted()
  }

  hasNoServableDevice(nodeId: string): boolean {
    const read = this.reads.get(nodeId)
    return read !== undefined && read.poolExcluded && read.nothingEligible
  }
}

/**
 * Can this node be given cameras? The armed mirror (its accelerators are gone)
 * AND the ledger (no device is eligible while the default pool is excluded) must
 * both say yes.
 */
export function isNodeInferenceUsable(
  mirror: Pick<NodeInferenceUsabilityMirror, 'isUsable'>,
  ledger: Pick<NodeDevicePoolLedger, 'hasNoServableDevice'>,
  nodeId: string,
): boolean {
  return mirror.isUsable(nodeId) && !ledger.hasNoServableDevice(nodeId)
}

/**
 * Every node placement skips — what the background refresher re-reads. A node
 * missing from this list is never read again while it is skipped, so it would
 * stay skipped after the operator fixes it.
 */
export function unusableNodeIds(
  mirror: Pick<NodeInferenceUsabilityMirror, 'unusableNodeIds'>,
  ledger: Pick<NodeDevicePoolLedger, 'noServableNodeIds'>,
): readonly string[] {
  return [...new Set([...mirror.unusableNodeIds(), ...ledger.noServableNodeIds()])].toSorted()
}
