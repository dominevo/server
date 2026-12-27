/**
 * How a rule's `serviceValue` gate survives an edit (planning#1662, D1301).
 *
 * A patch replaces `conditions` whole, and an editor that does not know the gate sends them
 * without it. So for this one condition absent KEEPS what is stored, and `null` removes it.
 */
import {
  NC_WHEN_UNKNOWN_DEFAULT,
  type NcConditions,
  type NcRulePatch,
  type NcServiceValueCondition,
} from '@dominevo/types'

type PatchedConditions = NonNullable<NcRulePatch['conditions']>

/** The gate as stored: what the rule does when the value is not known is always written. */
function withChoice(
  condition: NcServiceValueCondition,
  stored: NcServiceValueCondition | undefined,
): NcServiceValueCondition {
  return {
    ...condition,
    whenUnknown: condition.whenUnknown ?? stored?.whenUnknown ?? NC_WHEN_UNKNOWN_DEFAULT,
  }
}

/** The conditions a patch leaves on a rule that holds `stored`. */
export function mergedConditions(
  patched: PatchedConditions,
  stored: NcConditions | undefined,
): NcConditions {
  const { serviceValue, ...rest } = patched
  if (serviceValue === null) return rest
  const next = serviceValue ?? stored?.serviceValue
  return next === undefined
    ? rest
    : { ...rest, serviceValue: withChoice(next, stored?.serviceValue) }
}
