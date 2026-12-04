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
  stepActuatesAlarmPanel,
} from '@dominevo/types/client'
import type { ActionStep, NcRuleKind } from '@dominevo/types'
import {
  NC_COMMAND_ACTOR_KINDS,
  NC_COMMAND_OUTCOMES,
  NcConfirmExpectSchema,
  type NcConditions,
  type NcConfirmExpect,
} from './nc-wire.js'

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

export type NcConfirmOp = NcConfirmExpect['op']

/** The comparisons the AI confirm gate's count may be held to. */
export const NC_CONFIRM_OPS: readonly NcConfirmOp[] = NcConfirmExpectSchema.shape.op.options

/** A picked value back to an operator — `undefined` for "the model decides". */
export function parseConfirmOp(value: string): NcConfirmOp | undefined {
  return NC_CONFIRM_OPS.find((op) => op === value)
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

/** Vocabulary outcomes a `device-command` rule can be narrowed to (D1022). */
export const NC_COMMAND_OUTCOME_CHOICES: readonly string[] = NC_COMMAND_OUTCOMES

/** Who gave the command, as the transition audit names the actor (D1022). */
export const NC_COMMAND_ACTOR_KIND_CHOICES: readonly string[] = NC_COMMAND_ACTOR_KINDS

/** i18n key for one command outcome (`v2.nc.rules.editor.commandOutcomes.<outcome>`). */
export function commandOutcomeLabelKey(outcome: string): string {
  return `v2.nc.rules.editor.commandOutcomes.${outcome}`
}

/** i18n key for one command actor (`v2.nc.rules.editor.commandActorKinds.<kind>`). */
export function commandActorKindLabelKey(kind: string): string {
  return `v2.nc.rules.editor.commandActorKinds.${kind}`
}

/**
 * Is this rule one a snooze can never silence? The admin's
 * `isRuleSnoozeExempt`: true when the rule is ABOUT the panel (a system-event
 * alarm kind — the PUBLISHED list) or ACTUATES it (a command step whose
 * vocabulary action is on the alarm panel, among the steps of the Actions its
 * hooks and buttons name — `formActionSteps` / `storedActionSteps`). Derived,
 * never stored — the hub's `snooze-exempt` is the authority, and this exists
 * so the editor does not offer what the hub ignores.
 */
export function isSnoozeExempt(conditions: NcConditions, steps: readonly ActionStep[]): boolean {
  if (isAboutAlarm(conditions)) return true
  return steps.some(stepActuatesAlarmPanel)
}

function isAboutAlarm(conditions: NcConditions): boolean {
  return (conditions.systemEvent?.kinds ?? []).some((kind) => ALARM_KINDS.has(kind))
}
