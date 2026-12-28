/**
 * Which Action steps touch the alarm panel: the one rule the hub's alarm
 * membership, the admin rule editor and the viewer read (a step is stored by
 * vocabulary action id, D983).
 *
 * The ids are a literal on purpose: a client bundle (`@dominevo/types/client`)
 * reaches this module without the whole vocabulary. `alarm-steps.spec.ts`
 * keeps the list equal to the vocabulary's `alarm-panel` actions, and checks
 * that every id of {@link NC_UNREADABLE_ACTION_IDS} is in the vocabulary.
 */
import type { ActionStep, AutomationBodyStep } from '../automation/recipe.js'

/** A step of an Action at any depth: a top-level one, or one nested in a choose / parallel / repeat / else. */
type AnyActionStep = ActionStep | AutomationBodyStep

/** Every vocabulary action on the `alarm-panel` cap. */
export const NC_ALARM_PANEL_ACTION_IDS = [
  'alarm.trigger',
  'alarm.disarm',
  'alarm.arm.home',
  'alarm.arm.away',
  'alarm.arm.night',
  'alarm.arm.vacation',
  'alarm.arm.custom_bypass',
] as const

/** The action that pulls the panel's trigger (`alarm-panel.trigger`). */
export const NC_ALARM_TRIGGER_ACTION_ID = 'alarm.trigger'

/**
 * The actions that start something somebody wrote elsewhere: a script, an external automation,
 * whatever a button or a scene does. The step names the thing and not what it does.
 */
export const NC_UNREADABLE_ACTION_IDS = [
  'script.run',
  'haAutomation.trigger',
  'button.press',
] as const

const UNREADABLE_ACTIONS: ReadonlySet<string> = new Set(NC_UNREADABLE_ACTION_IDS)

const ALARM_PANEL_ACTIONS: ReadonlySet<string> = new Set(NC_ALARM_PANEL_ACTION_IDS)

/** A command step on the alarm panel (arm, disarm or trigger). */
export function stepActuatesAlarmPanel(step: AnyActionStep): boolean {
  return step.kind === 'command' && ALARM_PANEL_ACTIONS.has(step.actionId)
}

/** A command step that pulls the alarm panel's trigger. */
export function stepPullsAlarmTrigger(step: AnyActionStep): boolean {
  return step.kind === 'command' && step.actionId === NC_ALARM_TRIGGER_ACTION_ID
}

/**
 * A step that starts something whose content the hub cannot read: one of
 * {@link NC_UNREADABLE_ACTION_IDS}, or an HTTP request. What it leads to is not known.
 */
export function stepRunsUnreadableContent(step: AnyActionStep): boolean {
  if (step.kind === 'http-request') return true
  return step.kind === 'command' && UNREADABLE_ACTIONS.has(step.actionId)
}
