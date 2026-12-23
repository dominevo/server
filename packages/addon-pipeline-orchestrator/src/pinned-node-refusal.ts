/**
 * A camera pinned to a node the placement filter dropped (no usable inference
 * device) is never re-homed — the pin is the operator's word. It waits under
 * the refusal vocabulary (`no-eligible-device:<node>`, the one the attach
 * refusal already shows on the camera status), and the warning is said once per
 * change of that fact rather than on every dispatch and retry.
 */
import type { PendingReason } from './placement-ledger.js'

export interface PinnedNodeVerdict {
  /** The reason the camera waits under, or `null` when the pin is not what was dropped. */
  readonly reason: PendingReason | null
  /** `true` only the first time this (camera, node) fact is seen — log then. */
  readonly announce: boolean
}

export class PinnedNodeRefusals {
  private readonly last = new Map<number, PendingReason>()

  /**
   * `candidates` is the set before the usability filter, `usable` after it. A
   * filter that failed open (`usable` equals `candidates`) dropped nothing, so
   * nothing is claimed and the attach refusal names the cause.
   */
  evaluate(
    deviceId: number,
    pinnedNodeId: string | null,
    candidates: readonly string[],
    usable: readonly string[],
  ): PinnedNodeVerdict {
    if (
      pinnedNodeId === null ||
      !candidates.includes(pinnedNodeId) ||
      usable.includes(pinnedNodeId)
    ) {
      this.last.delete(deviceId)
      return { reason: null, announce: false }
    }
    const reason: PendingReason = `no-eligible-device:${pinnedNodeId}`
    const announce = this.last.get(deviceId) !== reason
    this.last.set(deviceId, reason)
    return { reason, announce }
  }

  clear(deviceId: number): void {
    this.last.delete(deviceId)
  }
}
