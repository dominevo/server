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
 * A read that failed or never happened is `noteUnread`: it records nothing and
 * clears the previous answer — a failed measurement is unknown, never "no
 * device" (D393). The node is then neither excluded nor refused.
 */
import type { InferenceDeviceEligibility } from './inference-device-model.js'
import { isDefaultPoolExcluded } from './inference-device-model.js'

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
