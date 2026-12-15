/**
 * rule-snooze — the per-rule "Snooze 30 min" action of the rules list, pure. Which rows can be
 * snoozed, which windows already silence a rule, and the wire payloads of the two writes. An unread
 * snooze list is `unknown`, never "not snoozed".
 */
import { NcConditionsSchema } from './form/nc-wire.js'
import { isSnoozeExempt } from './form/rule-field-choices.js'
import { buildSnoozeInput, isSnoozeActive, type NcSnooze } from './nc-model.js'
import type { RuleRow } from './rules-table.js'

export const RULE_SNOOZE_MINUTES = 30

export type RuleSnoozeState = 'snoozable' | 'snoozed' | 'unknown' | 'exempt'

/** Only an event rule can be snoozed, and not one about the alarm panel itself. */
export function isRuleSnoozable(row: RuleRow): boolean {
  if (row.family !== 'event') return false
  return !isSnoozeExempt(NcConditionsSchema.parse(row.stored['conditions'] ?? {}), [])
}

/** The ids of the windows that silence this rule right now. */
export function activeRuleSnoozeIds(
  snoozes: readonly NcSnooze[],
  ruleId: string,
  now: number,
): readonly string[] {
  return snoozes
    .filter((s) => s.scope === 'rule' && s.ruleId === ruleId && isSnoozeActive(s, now))
    .map((s) => s.id)
}

export function ruleSnoozeState(
  row: RuleRow,
  snoozes: readonly NcSnooze[] | undefined,
  now: number,
): RuleSnoozeState {
  if (!isRuleSnoozable(row)) return 'exempt'
  if (snoozes === undefined) return 'unknown'
  return activeRuleSnoozeIds(snoozes, row.ruleId, now).length > 0 ? 'snoozed' : 'snoozable'
}

export function ruleSnoozeInput(ruleId: string): ReturnType<typeof buildSnoozeInput> {
  return buildSnoozeInput({
    scope: 'rule',
    ruleId,
    deviceId: null,
    durationMinutes: RULE_SNOOZE_MINUTES,
  })
}
