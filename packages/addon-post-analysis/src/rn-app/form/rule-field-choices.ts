/**
 * rule-field-choices — what the parity controls of the rule editor OFFER.
 *
 * RN-free, so every offer is pinned against the mirror's schema in a node spec:
 * a chip the hub would refuse is a save that fails for a reason the operator
 * cannot see.
 */
import {
  NC_ALARM_SYSTEM_EVENT_KINDS,
  NC_GROUPING_MAX_SEC,
  NC_GROUPING_MIN_SEC,
  ruleGatedOnArmedState,
  stepActuatesAlarmPanel,
} from '@dominevo/types/client'
import type { ActionStep, NcRuleKind } from '@dominevo/types'
import { type NcConditions, type NcLinkedCameraMode, NcLinkedCameraModeSchema } from './nc-wire.js'

/** The cooldown stepper's ceiling. The hub accepts a day; a phone stepper past
 *  an hour is not a control anybody uses — a stored longer value still shows. */
export const NC_COOLDOWN_UI_MAX_SEC = 3_600
export const NC_COOLDOWN_STEP_SEC = 10

/** The grouping window stepper (D692): the cap's own 5..60, imported — never copied. */
export const NC_GROUPING_STEPPER = {
  min: NC_GROUPING_MIN_SEC,
  max: NC_GROUPING_MAX_SEC,
  step: 5,
} as const

/** Clip playback speeds offered (the admin's list). The schema is `1..8`. */
export const NC_CLIP_SPEED_CHOICES: readonly number[] = [1, 2, 3, 4, 6, 8]

/**
 * Is the linked-cameras mode meaningful for this kind? Only a SENSOR rule has
 * linked cameras to compose — every other kind's picture is its own camera's.
 */
export function linkedCamerasApplies(kind: NcRuleKind): boolean {
  return kind === 'sensor'
}

/** The linked-cameras choice as it is shown: the hub's default is one of the choices. */
export type NcLinkedCamerasChoice = NcLinkedCameraMode | 'hubDefault'

export const NC_LINKED_CAMERAS_CHOICES: readonly NcLinkedCamerasChoice[] = [
  'hubDefault',
  ...NcLinkedCameraModeSchema.options,
]

/** What a rule shows: one that stored no mode follows the hub's setting. */
export function linkedCamerasChoice(stored: NcLinkedCameraMode | undefined): NcLinkedCamerasChoice {
  return stored ?? 'hubDefault'
}

/** What a choice stores: the hub's default is the ABSENT field, every mode is written as it is. */
export function linkedCamerasFromChoice(
  choice: NcLinkedCamerasChoice,
): NcLinkedCameraMode | undefined {
  return choice === 'hubDefault' ? undefined : choice
}

/**
 * A zone the runtime can resolve. Blank is NOT a zone: an unset timezone means
 * "the hub's zone" and is written as absent.
 */
export function isValidTimeZone(zone: string): boolean {
  if (zone.trim().length === 0) return false
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/**
 * Every zone the runtime lists, or `null` when it cannot list them (Hermes
 * without `Intl.supportedValuesOf`) — the screen then offers a validated text
 * box instead of a picker with nothing in it.
 */
export function timeZoneChoices(): readonly string[] | null {
  if (typeof Intl.supportedValuesOf !== 'function') return null
  try {
    return Intl.supportedValuesOf('timeZone')
  } catch {
    return null
  }
}

const ALARM_KINDS: ReadonlySet<string> = new Set<string>(NC_ALARM_SYSTEM_EVENT_KINDS)

/**
 * Is this rule one a snooze can never silence? The admin's
 * `isRuleSnoozeExempt`: true when the rule is ABOUT the panel (a system-event
 * alarm kind — the PUBLISHED list), SETS OFF the alarm through a condition on an armed
 * state (a gate on an `armed_*` state) or ACTUATES it (a command step whose
 * vocabulary action is on the alarm panel, among the steps of the Actions its
 * hooks and buttons name — `formActionSteps` / `storedActionSteps`). Derived,
 * never stored — the hub's `snooze-exempt` is the authority, and this exists
 * so the editor does not offer what the hub ignores.
 */
export function isSnoozeExempt(conditions: NcConditions, steps: readonly ActionStep[]): boolean {
  if (isAboutAlarm(conditions) || ruleGatedOnArmedState({ conditions })) return true
  return steps.some(stepActuatesAlarmPanel)
}

function isAboutAlarm(conditions: NcConditions): boolean {
  return (conditions.systemEvent?.kinds ?? []).some((kind) => ALARM_KINDS.has(kind))
}
