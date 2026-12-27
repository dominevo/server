/**
 * Keep in front (planning#1636): for some minutes after a notification, the other pushes to the
 * same phone arrive without a sound, so the one that matters is not covered.
 *
 * Every rule may say it. ABSENT means the default of its kind, decided here and nowhere else, and
 * a read never writes the default back: a rule that never chose follows its kind.
 *
 * Imports no capability: the cap schemas import this module.
 */
import { z } from 'zod'

/** `0` = off. A closed list: a person picks one, never types a number. */
export const KEEP_IN_FRONT_MINUTES = [0, 1, 2, 5] as const
export const KeepInFrontMinSchema = z.literal(KEEP_IN_FRONT_MINUTES)
export type KeepInFrontMin = z.infer<typeof KeepInFrontMinSchema>

/** How a rule behind `app-rules` is delivered, beside its name. An absent key = its kind's default. */
export const RuleDeliverySchema = z.object({ keepInFrontMin: KeepInFrontMinSchema.optional() })
export type RuleDelivery = z.infer<typeof RuleDeliverySchema>

/**
 * The same two as a STORED rule is read: a value this version does not know (a later version wrote
 * it) is as if never chosen, so the rule keeps its kind's default and keeps firing. Every stored
 * body uses these; what a person sends is judged by the strict ones above.
 */
export const StoredKeepInFrontMinSchema = KeepInFrontMinSchema.optional().catch(undefined)
export const StoredRuleDeliverySchema = z
  .object({ keepInFrontMin: StoredKeepInFrontMinSchema })
  .optional()
  .catch(undefined)

/** The same with every default filled in: what a rule that says nothing does. */
export const ResolvedRuleDeliverySchema = z.object({ keepInFrontMin: KeepInFrontMinSchema })
export type ResolvedRuleDelivery = z.infer<typeof ResolvedRuleDeliverySchema>

/** What travels on a notification. Any minute count is read, so a later choice still arrives. */
export const NotificationKeepInFrontSchema = z.object({ minutes: z.number().int().min(1).max(60) })
export type NotificationKeepInFront = z.infer<typeof NotificationKeepInFrontSchema>

/** The rule kind that starts with it on. */
export const DOORBELL_RULE_KIND = 'doorbell'
/** Every other rule of the notification centre. */
const OTHER_RULE_KIND = 'other'

const DOORBELL_KEEP_IN_FRONT_MIN: KeepInFrontMin = 2

/** What a rule of this kind does when it says nothing. */
export function defaultDelivery(ruleKind: string): ResolvedRuleDelivery {
  return { keepInFrontMin: ruleKind === DOORBELL_RULE_KIND ? DOORBELL_KEEP_IN_FRONT_MIN : 0 }
}

/** The minutes of a rule: what it says, else the default of its kind. */
export function keepInFrontMinOf(
  ruleKind: string,
  chosen: KeepInFrontMin | undefined,
): KeepInFrontMin {
  return chosen ?? defaultDelivery(ruleKind).keepInFrontMin
}

/** The fields that make a notification-centre rule a doorbell rule. A half-built form fits too. */
export interface KeepInFrontRule {
  readonly delivery: string
  readonly conditions?: { readonly sensorKinds?: readonly string[] | undefined } | undefined
  readonly keepInFrontMin?: KeepInFrontMin | undefined
}

/** A rule about doorbells ONLY: one that also listens to a door is not a doorbell rule. */
export function deliveryRuleKindOf(rule: Omit<KeepInFrontRule, 'keepInFrontMin'>): string {
  const kinds = rule.conditions?.sensorKinds ?? []
  const doorbell =
    rule.delivery === 'device-event' &&
    kinds.length > 0 &&
    kinds.every((kind) => kind === DOORBELL_RULE_KIND)
  return doorbell ? DOORBELL_RULE_KIND : OTHER_RULE_KIND
}

/** The minutes of a rule of the notification centre, which does not go through `app-rules` yet. */
export function keepInFrontMinOfRule(rule: KeepInFrontRule): KeepInFrontMin {
  return keepInFrontMinOf(deliveryRuleKindOf(rule), rule.keepInFrontMin)
}

/** The field of a notification; nothing at all when the rule keeps nothing in front. */
export interface KeepInFrontField {
  readonly keepInFront?: NotificationKeepInFront
}

export function keepInFrontField(minutes: number | undefined): KeepInFrontField {
  return minutes !== undefined && minutes > 0 ? { keepInFront: { minutes } } : {}
}
