/**
 * The Notification Rules editor's TABS — split out of
 * `notification-rules.helpers.ts` (review M7). Pure.
 */

import type { NcConditions, NcDelivery, NcDroppedCondition } from '@dominevo/types'
import type { NcRuleEditorSectionKey, NcRuleKind } from '@dominevo/types'
import {
  droppedConditionsForKind,
  NC_SENSOR_TRANSITION_UNSUPPORTED_REASON,
  ruleEditorSectionsForKind,
  ruleKindOf,
} from '@dominevo/types'
import { conditionSupportedByRule } from './rule-form-parsers'
import { formScopedConditions, type NcRuleFormState } from './rule-form-state'
import i18n from '../../i18n/index'

// ── The editor's tabs ───────────────────────────────────────────────

/**
 * The rule dialog's tabs, in the order an operator meets them.
 *
 * Operator request, 2026-08-04: the dialog was ONE scrolling form holding every
 * setting a rule has, so authoring a simple rule meant scrolling past
 * everything a simple rule does not need. Ordered by how often a setting is
 * touched — not by how the schema is shaped.
 */
export type NcRuleTabKey = NcRuleEditorSectionKey

export interface NcRuleTab {
  readonly key: NcRuleTabKey
  readonly label: string
  /**
   * The `NcRuleFormState` fields this tab authors.
   *
   * Declared rather than inferred, and checked in the spec: a field that no tab
   * claims is a field the operator can no longer edit — silently, because the
   * form still round-trips it. That is the same failure as a schema mirror
   * dropping a key, and splitting one form into tabs is exactly what makes it
   * easy to cause.
   */
  readonly fields: readonly (keyof NcRuleFormState)[]
}

export const NC_RULE_TABS: readonly NcRuleTab[] = [
  {
    key: 'rule',
    get label() {
      return i18n.t('helpers.ruleFormTabs.tab_rule')
    },
    fields: [
      'name',
      'tags',
      'enabled',
      'delivery',
      'groupingSec',
      'groupWithinSec',
      'keepInFrontMin',
      'targetIds',
      'targetUsers',
      'targetParams',
      'targetOverrides',
    ],
  },
  {
    key: 'devices',
    get label() {
      return i18n.t('helpers.ruleFormTabs.tab_devices')
    },
    fields: ['deviceScope'],
  },
  {
    key: 'conditions',
    get label() {
      return i18n.t('helpers.ruleFormTabs.tab_conditions')
    },
    fields: ['conditions', 'classScope', 'schedule'],
  },
  {
    key: 'notification',
    get label() {
      return i18n.t('helpers.ruleFormTabs.tab_notification')
    },
    fields: [
      'priority',
      'mediaImage',
      'mediaGif',
      'mediaClip',
      'mediaAudio',
      'mediaLive',
      'mediaDevices',
      'mediaProfile',
      'mediaClipSpeed',
      'mediaLinkedCameras',
      'mediaPrimaryCameras',
      'mediaWakeSleepingCamera',
      'templateTitle',
      'templateBody',
      'systemEventDelivery',
    ],
  },
  {
    key: 'actions',
    get label() {
      return i18n.t('helpers.ruleFormTabs.tab_actions')
    },
    fields: ['actions'],
  },
  {
    key: 'advanced',
    get label() {
      return i18n.t('helpers.ruleFormTabs.tab_advanced')
    },
    fields: [
      'snoozeAllowGlobal',
      'snoozeOptions',
      'offerAlertAction',
      'cooldownSec',
      'cooldownScope',
      'cooldownGranularity',
      'opensOn',
      'replacesRuleIds',
      'replacesWaitSec',
      'replacesSilenceSec',
    ],
  },
]

/** What the conditions tab is called, per kind: where the kind has an area of its own, its name. */
const CONDITIONS_TAB: Readonly<Record<NcRuleKind, string>> = {
  detection: 'helpers.ruleFormTabs.tab_conditions',
  sensor: 'helpers.ruleFormTabs.tab_conditions',
  occupancy: 'helpers.ruleFormTabs.condOccupancy',
  sound: 'helpers.ruleFormTabs.condSound',
  'device-events': 'helpers.ruleFormParsers.sec_deviceEvents_label',
  system: 'helpers.ruleFormParsers.sec_system_label',
  alarm: 'helpers.ruleFormParsers.sec_alarm_label',
  mixed: 'helpers.ruleFormParsers.sec_mixed_label',
}

/**
 * The tabs a rule with THIS trigger actually shows.
 *
 * A `system-event` rule has no device scope — `conditions.devices` is not
 * evaluated for it, and `buildRuleInput` refuses to write it — so the Devices
 * tab is dropped rather than shown and ignored. The conditions tab is renamed
 * because for this trigger it holds exactly one question: which events.
 *
 * `NC_RULE_TABS` stays the canonical claim list: the spec checks every form
 * field is claimed exactly once there, that its keys and order are the shared
 * `NC_RULE_EDITOR_SECTION_ORDER`, and that the only field this subset gives up
 * is the one the trigger cannot use.
 */
export function ruleTabsFor(
  delivery: NcDelivery,
  conditions: NcConditions = {},
): readonly NcRuleTab[] {
  // WHICH tabs a kind shows, and in what order, is `ruleEditorSectionsForKind`
  // in `@dominevo/types` — the call the phone's editor reads too; the labels
  // and the field claims are local.
  // A system rule has no device scope, so that tab is dropped rather than
  // shown and ignored; a sound or occupancy rule is NAMED on its tab, because
  // "Conditions" is the only place either feature exists. The Notification tab
  // always stays: priority and the template matter even for a kind with no
  // picture.
  const tabs: NcRuleTab[] = []
  const kind = ruleKindOf({ delivery, conditions })
  for (const section of ruleEditorSectionsForKind(kind)) {
    const tab = NC_RULE_TABS.find((candidate) => candidate.key === section.key)
    if (tab === undefined) continue
    tabs.push(section.key === 'conditions' ? { ...tab, label: i18n.t(CONDITIONS_TAB[kind]) } : tab)
  }
  return tabs
}

/** What the conditions tab is CALLED for a rule defined by one condition. */
export function conditionTabLabel(conditions: NcConditions): string | undefined {
  if (conditions.audio !== undefined) return i18n.t('helpers.ruleFormTabs.condSound')
  if (conditions.occupancy !== undefined) return i18n.t('helpers.ruleFormTabs.condOccupancy')
  return undefined
}

/**
 * Conditions this form CARRIES that its kind cannot use — what Save will drop.
 *
 * Surfaced next to the Save button rather than applied silently: each one is a
 * condition the engine fails closed on for this subject, so the rule is
 * currently enabled and permanently silent, and dropping it is what makes it
 * fire again. An operator has to be able to see that their `sensorKinds` filter
 * is about to go, and why.
 */
export function droppedConditions(form: NcRuleFormState): readonly NcDroppedCondition[] {
  const kind = ruleKindOf(form)
  // Judged on what the form MEANS, scope axes included (D641): a sound rule
  // carrying a class scope must SAY it drops it.
  const byKind = droppedConditionsForKind(formScopedConditions(form), kind)
  // D640: a sensor rule carrying "Notify when" over a kind with no raise.
  const unsupported =
    kind === 'sensor' &&
    form.conditions.sensorTransition !== undefined &&
    form.conditions.sensorDwell === undefined &&
    !conditionSupportedByRule('sensorTransition', form.conditions)
  // planning#1145: a dwell over a kind with no level, or beside "Notify when".
  const dwellUnsupported =
    kind === 'sensor' &&
    form.conditions.sensorDwell !== undefined &&
    !conditionSupportedByRule('sensorDwell', form.conditions)
  const dwellExclusive =
    form.conditions.sensorDwell !== undefined && form.conditions.sensorTransition !== undefined
  return [
    ...byKind,
    ...(unsupported
      ? [
          {
            conditionId: 'sensorTransition',
            reason: NC_SENSOR_TRANSITION_UNSUPPORTED_REASON,
          },
        ]
      : []),
    ...(dwellUnsupported
      ? [
          {
            conditionId: 'sensorDwell',
            reason: NC_SENSOR_DWELL_UNSUPPORTED_REASON,
          },
        ]
      : []),
    ...(dwellExclusive && !dwellUnsupported
      ? [
          {
            conditionId: 'sensorTransition',
            reason: NC_SENSOR_DWELL_EXCLUSIVE_REASON,
          },
        ]
      : []),
  ]
}

const NC_SENSOR_DWELL_UNSUPPORTED_REASON =
  'A sensor kind without an open / closed level (a doorbell, say) has nothing to stay in, so “stays in a state” could never fire.'
const NC_SENSOR_DWELL_EXCLUSIVE_REASON =
  '“Stays in a state” fires on the hold, not on the change, so it replaces “Notify when”.'

/** The tab a dialog opens on — the common case, always. */
export const DEFAULT_NC_RULE_TAB: NcRuleTabKey = 'rule'

/**
 * Narrow the tab primitive's raw string back to a known key (no cast — same
 * discipline as `parseDelivery`). An unknown value returns undefined so the
 * caller keeps the current tab rather than blanking the dialog.
 */
export function parseRuleTab(value: string): NcRuleTabKey | undefined {
  return NC_RULE_TABS.find((tab) => tab.key === value)?.key
}
