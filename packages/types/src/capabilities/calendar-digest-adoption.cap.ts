import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `calendar-digest-adoption` (planning#1452): the ONE-RELEASE hand-over of the calendar digest
 * rules from the notification centre to the `calendars` builtin, which offers them through
 * `notification-source` from now on. It is deleted together with the old rows one release later.
 *
 * It is not a way to create a rule: only the notification centre may call it (the transport's
 * `callerAddonId` stamp; the cap is in `CALLER_STAMPED_CAPABILITIES` and `ADDON_KEYED_CAPS`), and a
 * rule already adopted, edited or deleted by its owner is never written again.
 *
 * An ANSWER is final knowledge: `adopted` and `already` mean the calendars side sends this rule
 * from now on, `refused` means it stored nothing. A throw says nothing about what was stored, and
 * the old side must then neither send the rule nor drop it, only ask again.
 */

/** The addon id the hand-over is stamped with: the notification centre's. */
export const CALENDAR_DIGEST_ADOPTION_CALLER = 'pipeline-analytics'

/** Whether a call was stamped by the notification centre. */
export function isCalendarDigestAdoptionCaller(input: unknown): boolean {
  if (typeof input !== 'object' || input === null) return false
  return Reflect.get(input, 'callerAddonId') === CALENDAR_DIGEST_ADOPTION_CALLER
}

export const CalendarDigestAdoptInputSchema = z.object({
  /** Kept: the same id on both sides is what makes the hand-over repeatable. */
  id: z.string().min(1).max(150),
  name: z.string().max(200),
  enabled: z.boolean(),
  ownerUserId: z.string().min(1),
  /** The `config` of a rule of kind `digest`. */
  config: z.record(z.string(), z.unknown()),
  createdAt: z.number().int(),
  updatedAt: z.number().int(),
  /** The end of the last schedule window the old side is done with; absent = none. */
  generatedAt: z.number().int().optional(),
  /** A window the old side handed over for SOME of the targets: the others are still owed. */
  settled: z
    .object({ windowEndMs: z.number().int(), targetIds: z.array(z.string().min(1)) })
    .optional(),
})
export type CalendarDigestAdoptInput = z.infer<typeof CalendarDigestAdoptInputSchema>

export const CalendarDigestAdoptOutputSchema = z.object({
  status: z.enum(['adopted', 'already', 'refused']),
  /** Why it was refused: words for the log and the web admin. */
  reason: z.string().optional(),
})
export type CalendarDigestAdoptOutput = z.infer<typeof CalendarDigestAdoptOutputSchema>

export const calendarDigestAdoptionCapability = {
  name: 'calendar-digest-adoption',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** Take over one digest rule, once. Refused for every caller but the notification centre. */
    adopt: method(CalendarDigestAdoptInputSchema, CalendarDigestAdoptOutputSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.INTERNAL },
} as const satisfies CapabilityDefinition
export type ICalendarDigestAdoptionProvider = InferProvider<typeof calendarDigestAdoptionCapability>
