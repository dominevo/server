import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import {
  NotificationAskChoiceIdSchema,
  NotificationAskStepIdSchema,
} from '../schemas/notification-ask.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `notification-answers` — how an answer given inside a notification reaches the addon that
 * raised it (planning#1504). An addon that raises a content with an `ask` block registers a
 * provider; the notification centre hands it every answer a person gave, one call per answered
 * step, routed to ONE provider by the `addonId` the generated collection router takes from the
 * call input.
 *
 * The hand-over is AT LEAST ONCE: the centre keeps the answer in a durable ledger and calls
 * again, with the same `answerId`, until the provider answers. A provider MUST deduplicate on
 * `answerId` and apply each one once. A call that takes more than 30 s counts as failed and is
 * not cancelled, so the same answer can arrive again while the first call still runs, and two
 * answers can arrive in any order. `ignored` is final too (already reviewed elsewhere, a person the notification was not
 * raised for): it is never called again.
 *
 * WHO hands over is the transport's `callerAddonId` stamp (the cap is in
 * `CALLER_STAMPED_CAPABILITIES` and `ADDON_KEYED_CAPS`), and an HTTP session cannot state one.
 * The routing path does not check it: EVERY provider's `deliver` starts with
 * `if (!isNotificationAnswersCaller(input)) throw …` and takes nothing from another caller.
 *
 * `correct` comes from the hub's frozen copy of the content, never from the phone. An answer
 * decides nothing but the person's own review: it must never unlock, confirm or authorise
 * anything.
 */

/** The addon id the hand-over is stamped with: the notification centre's. */
export const NOTIFICATION_ANSWERS_CALLER = 'pipeline-analytics'

/**
 * Whether a `deliver` call was stamped by the notification centre. A provider calls this on the
 * input it was given, before anything else, and refuses the call when it is false: an answer
 * from any other caller, or from a call with no stamp, is not a person's answer.
 */
export function isNotificationAnswersCaller(input: unknown): boolean {
  if (typeof input !== 'object' || input === null) return false
  return Reflect.get(input, 'callerAddonId') === NOTIFICATION_ANSWERS_CALLER
}

export const NotificationAnswerDeliverInputSchema = z.object({
  /** Stable for (addon, occurrence, user, step): the same on every attempt. */
  answerId: z.string().min(1).max(64),
  /** What was answered: a step of an `ask` block. */
  kind: z.literal('step'),
  /** The key the addon raised the notification under. */
  occurrenceKey: z.string().min(1).max(200),
  /** The person who answered: the verified user of the device that posted it. */
  userId: z.string().min(1),
  stepId: NotificationAskStepIdSchema,
  choiceId: NotificationAskChoiceIdSchema,
  /** Whether the choice is the step's right one. Absent when the step has none. */
  correct: z.boolean().optional(),
  /** Epoch ms of the tap, clamped by the hub to between the send and the receipt. */
  answeredAt: z.number().int().nonnegative(),
  /** 1 on the first call, one more on every retry. */
  attempt: z.number().int().min(1),
})
export type NotificationAnswerDeliverInput = z.infer<typeof NotificationAnswerDeliverInputSchema>

export const NotificationAnswerDeliverOutputSchema = z.object({
  /** Both are final: `accepted` was applied, `ignored` was deliberately not. */
  status: z.enum(['accepted', 'ignored']),
  /** Why it was ignored: a word for the log, never a text for a person. */
  reason: z.string().max(100).optional(),
})
export type NotificationAnswerDeliverOutput = z.infer<typeof NotificationAnswerDeliverOutputSchema>

export const notificationAnswersCapability = {
  name: 'notification-answers',
  scope: 'system',
  mode: 'collection',
  // Admin: the tier gates sessions and tokens, never addons. Only the notification centre calls
  // this cap; a person's answer enters through `content/<dlv>/answers`, never through here.
  methods: {
    /** Hand one answer to the addon that raised the notification. A throw is retried. */
    deliver: method(NotificationAnswerDeliverInputSchema, NotificationAnswerDeliverOutputSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.INTERNAL },
} as const satisfies CapabilityDefinition
export type INotificationAnswersProvider = InferProvider<typeof notificationAnswersCapability>
