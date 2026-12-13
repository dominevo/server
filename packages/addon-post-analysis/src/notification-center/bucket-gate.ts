/**
 * bucket-gate — the dispatch-time re-judgement of a rule that delivers to a notification bucket.
 *
 * The save-time ownership check can go stale: the grant that let the owner use a bucket may be revoked
 * after the rule was saved. A global rule (no owner) is an administrator's and passes. Anything that
 * cannot be read throws, and the dispatcher fails closed.
 */
import { audienceOfTarget, bucketIdOfTarget } from '@dominevo/types'
import type { NcRule } from '@dominevo/types'
import type { BucketGateVerdict } from './dispatcher.js'

export interface BucketGateReads {
  /** Absent: buckets are not re-checked. */
  readonly listUsableTargetIds?: ((userId: string) => Promise<readonly string[]>) | undefined
  readonly getRule: (ruleId: string) => Pick<NcRule, 'ownerUserId'> | null
}

export async function judgeBucketTarget(
  reads: BucketGateReads,
  ruleId: string,
  targetId: string,
): Promise<BucketGateVerdict> {
  // An audience is gated like a group: only an owner who may address it (an administrator) passes.
  if (bucketIdOfTarget(targetId) === null && audienceOfTarget(targetId) === null) {
    return { allowed: true }
  }
  const read = reads.listUsableTargetIds
  if (read === undefined) return { allowed: true }
  const rule = reads.getRule(ruleId)
  if (rule === null) {
    return {
      allowed: false,
      reason: `rule not found: ${ruleId}`,
      permanent: true,
    }
  }
  if (rule.ownerUserId === undefined) return { allowed: true }
  const usable = await read(rule.ownerUserId)
  if (usable.includes(targetId)) return { allowed: true }
  return {
    allowed: false,
    reason: `the rule owner can no longer use ${targetId}`,
    permanent: true,
  }
}
