/**
 * rule-editor-tabs — what the rule editor's TAB STRIP decides, apart from drawing it. Pure.
 *
 * Which tabs a rule shows, their order and the kind's rename of Conditions are the shared model
 * (`ruleEditorSectionsForKind` in `@dominevo/types`, read through `editorSectionsFor`) — the admin
 * dialog's tabs are the same call. This file adds the two things only the phone needs: which tab to
 * show when the current one disappears, and which tab a validation problem belongs to.
 */
import type { NcRuleEditorSectionKey } from '@dominevo/types'
import type { RuleFormProblem } from '../form/rule-editor.js'

/**
 * The tab each save-blocking problem is fixed on — exhaustive, so a new `RuleFormProblem` cannot be
 * added without saying where it lives (the problem text names the same tab in brackets).
 */
export const RULE_PROBLEM_TAB: Readonly<Record<RuleFormProblem, NcRuleEditorSectionKey>> = {
  name: 'rule',
  targets: 'rule',
  groupingSec: 'rule',
  groupedConfirm: 'advanced',
  actions: 'actions',
  addonEventKinds: 'conditions',
  // The summary problems are fixed by `SystemEventDeliveryField`, drawn on the Notification tab
  // (the form field `systemEventDelivery`).
  summaryFamily: 'notification',
  summaryNoSendTime: 'notification',
  summaryDegenerateWindow: 'notification',
  noMode: 'notification',
  noInstantKind: 'notification',
  // Admin-wired actions are removed on the Actions tab — which only an admin has.
  summaryActions: 'actions',
  // A non-admin cannot remove an admin's actions (and has no Actions tab); the closest control is
  // the summary choice they would have to move away from.
  summaryActionsByAdmin: 'notification',
}

/** The tabs that hold at least one of these problems. */
export function tabsWithProblems(
  problems: readonly RuleFormProblem[],
): ReadonlySet<NcRuleEditorSectionKey> {
  return new Set(problems.map((problem) => RULE_PROBLEM_TAB[problem]))
}

/**
 * The tab to show: `current` while this rule still has it, else the first. Editing a rule can remove
 * a tab (moving the trigger to a system event drops Devices), and the edit that does it is made on
 * another tab, so the fallback only matters if the strip changes under the operator.
 */
export function activeTabOf<T extends { readonly key: NcRuleEditorSectionKey }>(
  tabs: readonly T[],
  current: NcRuleEditorSectionKey,
): NcRuleEditorSectionKey {
  return tabs.some((tab) => tab.key === current) ? current : (tabs[0]?.key ?? 'rule')
}
