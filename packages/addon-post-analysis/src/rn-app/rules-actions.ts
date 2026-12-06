/**
 * rules-actions — the wire calls and the confirmation copy of a rule row's actions, pure. One row can be an
 * event rule, a timelapse or a digest; the call differs, the gesture does not.
 */
import { familyDeleteCall, familyEnabledCall, FAMILY_ACTIONS } from './form/family-write.js'
import type { NcActionInput } from './nc-api.js'
import type { Translate } from './i18n/translate.js'
import { duplicateInput, type RuleRow } from './rules-table.js'

export interface RuleCall {
  readonly action: string
  readonly input: NcActionInput
}

export function enabledCall(row: RuleRow, enabled: boolean): RuleCall {
  if (row.family === 'event') {
    return { action: 'nc.updateRule', input: { ruleId: row.ruleId, patch: { enabled } } }
  }
  return familyEnabledCall(row.family, row.ruleId, enabled)
}

/** The caller opting ONE of their own notifiers in or out of an event rule. */
export function notifyMeCall(row: RuleRow, targetId: string, enabled: boolean): RuleCall {
  return { action: 'nc.setRuleTargetEnabled', input: { ruleId: row.ruleId, targetId, enabled } }
}

/** "Notify me" on a rule as a whole: one call per own notifier the rule addresses. */
export function notifyMeCalls(row: RuleRow, enabled: boolean): readonly RuleCall[] {
  return row.ownTargetIds.map((id) => notifyMeCall(row, id, enabled))
}

export function deleteCall(row: RuleRow): RuleCall {
  if (row.family === 'event') return { action: 'nc.deleteRule', input: { ruleId: row.ruleId } }
  return familyDeleteCall(row.family, row.ruleId)
}

export function duplicateCall(row: RuleRow, name: string): RuleCall {
  const rule = duplicateInput(row.stored, name)
  if (row.family === 'event') return { action: 'nc.createRule', input: { rule } }
  return { action: FAMILY_ACTIONS[row.family].upsert, input: { rule } }
}

export interface RuleConfirmCopy {
  readonly title: string
  readonly message: string
  readonly confirmLabel: string
}

/** The in-app confirmation of a delete: it names the rule being deleted. */
export function deleteConfirm(row: RuleRow, t: Translate): RuleConfirmCopy {
  return {
    title: t('app.rules.deleteTitle'),
    message: t('app.rules.deleteMessage', { name: row.name }),
    confirmLabel: t('app.rules.delete'),
  }
}
