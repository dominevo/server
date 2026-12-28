/**
 * Does a rule BELONG TO THE ALARM — and, with D640's chosen edge, can it then
 * still fire at all?
 *
 * `ruleBelongsToAlarm` is D630's predicate: such a rule fires on an opening's
 * OPENING edge only (the engine refuses a closing edge, `rule-engine.ts`). It
 * lived in the engine alone; it is hoisted here because an EDITOR needs the
 * same answer to warn about a rule that asks for the other edge — an alarm rule
 * over contacts set to "only when it clears" passes every save check and never
 * fires, and the operator was never told. One predicate, so the engine and the
 * warning cannot disagree about which rules are the alarm.
 *
 * Structural inputs (conditions + the ENABLED on-match Action ids), so the
 * admin's form state and the engine's rule both answer without a cast.
 *
 * TWO QUESTIONS, TWO DEFAULTS. Both read an Action's steps through
 * {@link NcAlarmMembershipSubject.actionStepsOf}, and they differ when the steps
 * are not known:
 *
 *  - {@link ruleBelongsToAlarm} decides what an alarm rule does NOT hear (a
 *    closing). An Action must PROVE membership with its own steps; unknown is
 *    "not the alarm", and the cost is one closing notification too many.
 *  - {@link ruleHearsDoorAsAlarm} decides whether an open door on a lock is told
 *    (D1308). There the roles turn: "not the alarm" is the SILENT answer, so
 *    that one must be proven, through every Action the rule's Actions run. A
 *    step that starts something the hub cannot read (`stepRunsUnreadableContent`)
 *    proves nothing. An ordinary device command counts as harmless: that
 *    something else acts on the device and pulls the panel is not visible here.
 */
import type { ActionStep } from '../automation/recipe.js'
import { actionIdsCalledBy, flattenActionSteps } from '../automation/action-graph.js'
import { stepPullsAlarmTrigger, stepRunsUnreadableContent } from './alarm-steps.js'
import type { NcConditions, NcRuleActions } from '../capabilities/notification-rules.cap.js'

const ARMED_WORD_PREFIX = 'armed_'

/**
 * The sensor-event kinds that are OPENINGS to the alarm — the keys of the
 * engine's opening table (`alarm-openings.ts`, which is checked against this
 * list with `satisfies`). Only these carry an opening edge the alarm refuses.
 */
export const NC_ALARM_OPENING_EVENT_KINDS = ['contact', 'cover', 'lock', 'switch'] as const
export type NcAlarmOpeningEventKind = (typeof NC_ALARM_OPENING_EVENT_KINDS)[number]

/**
 * Opening caps that can be ACTUATED to a secure state on arm (close / lock /
 * off). Contacts are openings but not controllable — they only block.
 */
export const NC_ALARM_CONTROLLABLE_CAPS = ['cover', 'lock-control', 'switch'] as const
export type NcAlarmControllableCap = (typeof NC_ALARM_CONTROLLABLE_CAPS)[number]

export function isAlarmControllableCap(cap: string): cap is NcAlarmControllableCap {
  return (NC_ALARM_CONTROLLABLE_CAPS as readonly string[]).includes(cap)
}

/** What the alarm-membership question reads off a rule. */
export interface NcAlarmMembershipSubject {
  readonly conditions: Pick<NcConditions, 'deviceState' | 'sensorKinds' | 'sensorTransition'>
  /** The rule's actions block. Absent = no actuation. */
  readonly actions?: NcRuleActions
  /**
   * Resolve an Action's steps. Required when the rule has an `onTrigger`
   * Action — without it that Action cannot prove membership.
   */
  readonly actionStepsOf?: (actionId: string) => readonly ActionStep[] | undefined
}

function actionPullsAlarmTrigger(
  actionId: string,
  actionStepsOf: ((actionId: string) => readonly ActionStep[] | undefined) | undefined,
): boolean {
  const steps = actionStepsOf?.(actionId)
  if (steps === undefined) return false
  return flattenActionSteps(steps).some(stepPullsAlarmTrigger)
}

/**
 * May this Action, or one it runs, pull the panel's trigger? `true` unless every step is known,
 * none does, and none starts something the hub cannot read. An Action met again (a cycle) adds
 * nothing to the answer already being found.
 */
function actionMayPullAlarm(
  actionId: string,
  actionStepsOf: NcAlarmMembershipSubject['actionStepsOf'],
  met: Set<string>,
): boolean {
  if (met.has(actionId)) return false
  met.add(actionId)
  const steps = actionStepsOf?.(actionId)
  if (steps === undefined) return true
  return (
    flattenActionSteps(steps).some(
      (step) => stepPullsAlarmTrigger(step) || stepRunsUnreadableContent(step),
    ) || actionIdsCalledBy(steps).some((called) => actionMayPullAlarm(called, actionStepsOf, met))
  )
}

/** The panel's words, beside `armed_*`, that say the alarm is on its way or going off. */
const ALARM_ACTIVE_WORDS: ReadonlySet<string> = new Set(['arming', 'pending', 'triggered'])

/** True when the rule's deviceState gate names any `armed_*` word. */
export function ruleGatedOnArmedState(rule: NcAlarmMembershipSubject): boolean {
  return (rule.conditions.deviceState?.states ?? []).some((s) =>
    s.trim().toLowerCase().startsWith(ARMED_WORD_PREFIX),
  )
}

/**
 * A rule belongs to the alarm when its `deviceState` gate names ANY device's
 * `armed_*` word, or an on-match Action pulls the alarm panel's trigger
 * (D630). Button-only Actions do NOT count — they are not an automatic
 * escalation.
 */
export function ruleBelongsToAlarm(rule: NcAlarmMembershipSubject): boolean {
  if (ruleGatedOnArmedState(rule)) return true
  for (const actionId of rule.actions?.onTrigger ?? []) {
    if (actionPullsAlarmTrigger(actionId, rule.actionStepsOf)) return true
  }
  return false
}

/**
 * Is an open door an OPENING of the lock for this rule, whatever its bolt says (D1308)? In doubt
 * it is: a rule gated on an active panel, one whose on-match Action reaches the panel's trigger at
 * any depth, and one whose Actions cannot all be read or start something that cannot. Any other
 * rule is judged on the bolt alone.
 */
export function ruleHearsDoorAsAlarm(rule: NcAlarmMembershipSubject): boolean {
  if (ruleGatedOnArmedState(rule)) return true
  const gate = rule.conditions.deviceState?.states ?? []
  if (gate.some((state) => ALARM_ACTIVE_WORDS.has(state.trim().toLowerCase()))) return true
  const met = new Set<string>()
  return (rule.actions?.onTrigger ?? []).some((id) =>
    actionMayPullAlarm(id, rule.actionStepsOf, met),
  )
}

/**
 * A rule gated on `armed_*` auto-triggers the Dominevo `alarm-panel` on match
 * — no `onTrigger` Action required. Sirens are never part of this path.
 * An explicit `alarm-panel.trigger` step without an armed gate stays
 * explicit actuation only ({@link ruleBelongsToAlarm}).
 */
export function ruleAutoTriggersAlarm(rule: NcAlarmMembershipSubject): boolean {
  return ruleGatedOnArmedState(rule)
}

function isOpeningKind(kind: string): boolean {
  const k = kind.trim().toLowerCase()
  return NC_ALARM_OPENING_EVENT_KINDS.some((opening) => opening === k)
}

/** Copy the editors show when {@link sensorTransitionNeverFires} is true. */
export const NC_SENSOR_TRANSITION_NEVER_FIRES_WARNING =
  'This rule belongs to the alarm, and an alarm rule fires only when an opening OPENS. Set to “only when it clears”, it can never fire.'

/**
 * An alarm rule over openings only, asking for the CLEAR: the alarm edge
 * refuses every closing, and the chosen edge refuses every opening, so nothing
 * is left (D640 × D630). Not refused on save — alarm membership is derived and
 * can change with an action edit — but every editor must SAY it.
 */
export function sensorTransitionNeverFires(rule: NcAlarmMembershipSubject): boolean {
  if (rule.conditions.sensorTransition !== 'cleared') return false
  const kinds = rule.conditions.sensorKinds ?? []
  if (kinds.length === 0 || !kinds.every(isOpeningKind)) return false
  return ruleBelongsToAlarm(rule)
}
