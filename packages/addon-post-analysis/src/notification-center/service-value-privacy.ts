/**
 * Who may be told what the `serviceValue` gate of a personal rule did (planning#1662, D1301).
 *
 * The gate reads what the rule's owner reads, so its outcome is a fact about that person. The owner
 * is told. Everybody else, the logs and the stored records included, is not told whether the rule
 * fired, nor what refused an event: naming any other condition would say that this one passed.
 */
import type { NcRule, NcRuleInput } from '@dominevo/types'
import type { NcGroupedDropReason } from './grouped/grouped-close-pass.js'
import type { NcRuleStatus } from './rule-status.js'

type GatedRule = Pick<NcRule | NcRuleInput, 'ownerUserId' | 'conditions'>

/** What a log or a record says in place of what it may not say. */
export const WITHHELD_REASON = 'withheld'

/** Who alone is told what this rule does; `undefined` for a rule that has no such person. */
export function gateOwnerOf({ ownerUserId, conditions }: GatedRule): string | undefined {
  return conditions.serviceValue === undefined ? undefined : ownerUserId
}

export function isPersonallyGated(rule: GatedRule): boolean {
  return gateOwnerOf(rule) !== undefined
}

/** May `userId` be told what the gate does? A `null` user is nobody in particular. */
export function mayKnowGate(rule: GatedRule, userId: string | null): boolean {
  return !isPersonallyGated(rule) || rule.ownerUserId === userId
}

/**
 * What a write beside the rule itself asks (its AI text, its phones, its waiting deliveries, a
 * silence for everybody): the owner's alone while the gate is there. An edit of the rule is judged
 * by `assertServiceGateOwner`.
 */
export function assertGateOwner(rule: GatedRule | null, userId: string, what: string): void {
  if (rule === null || mayKnowGate(rule, userId)) return
  throw new Error(`forbidden: only the owner of this rule ${what} while it has a service condition`)
}

/** Why a member of a grouped window was dropped, as a record may name it. */
export function loggedDrop(
  rule: GatedRule,
  reason: NcGroupedDropReason | undefined,
): NcGroupedDropReason | undefined {
  return reason === undefined || !isPersonallyGated(rule)
    ? reason
    : `failed-condition:${WITHHELD_REASON}`
}

/** The live status of a rule, for somebody who may not be told what its gate does. */
export const WITHHELD_STATUS: NcRuleStatus = {
  kind: 'none',
  reason: 'only the owner of this rule is told what it is doing now',
}
