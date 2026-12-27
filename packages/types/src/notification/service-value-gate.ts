/**
 * THE SERVICE GATE of a notification rule (planning#1662, D1301): "only while rain is expected".
 * One pure reader, so the engine, the dwell host and both testers cannot disagree.
 *
 * The answer to "does it hold" is three-valued, as for every condition (D1287). What a rule does
 * with "not known" is written in the rule: `notify` sends all the same, `skip` stays silent.
 *
 * Pure, RN-safe.
 */
import { compareValues } from '../automation/hold.js'
import {
  NC_WHEN_UNKNOWN_DEFAULT,
  type NcServiceGateReading,
  type NcServiceValueCondition,
} from '../capabilities/notification-rules.cap.js'
import type { ServiceValueAnswer } from '../service/refs.js'

/** Read the gate on the service's answer; `undefined` = nothing could be asked. */
export function serviceGateOf(
  condition: NcServiceValueCondition,
  answer: ServiceValueAnswer | undefined,
): NcServiceGateReading {
  const whenUnknown = condition.whenUnknown ?? NC_WHEN_UNKNOWN_DEFAULT
  if (answer === undefined || answer.value === null) {
    return {
      verdict: null,
      reason: answer?.reason ?? 'read-failed',
      whenUnknown,
      passes: whenUnknown === 'notify',
    }
  }
  const verdict = compareValues(answer.value, condition.operator, condition.value)
  return { verdict, whenUnknown, passes: verdict }
}
