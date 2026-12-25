import { z } from 'zod'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `notification-audience`: which people may be told about a subject (planning#1589). An addon
 * whose things not everybody may see registers a provider; before every send of a notification
 * the addon raised, or of a rule on one of the addon's events, the notification centre asks it
 * which of the hub's people may see ALL the ids the notification is about, routed to ONE provider
 * by `addonId`.
 *
 * NAMING THE CAP IN THE MANIFEST IS THE DECLARATION. From then on a notification of that addon
 * reaches nobody unless the provider names them: no answer, an error, an answer later than
 * `NOTIFICATION_AUDIENCE_TIMEOUT_MS`, and a notification with no subject at all reach nobody.
 *
 * An id the provider does not know bars everybody: it answers no user at all.
 *
 * WHO asks is the transport's `callerAddonId` stamp (the cap is in `CALLER_STAMPED_CAPABILITIES`
 * and `ADDON_KEYED_CAPS`), and an HTTP session cannot state one. The routing path does not check
 * it: EVERY provider's `whoMaySee` starts with `if (!isNotificationAudienceCaller(input)) throw …`,
 * because the answer tells what is hidden from whom.
 */

/** The addon id the question is stamped with: the notification centre's. */
export const NOTIFICATION_AUDIENCE_CALLER = 'pipeline-analytics'

/** How long the centre waits for the answer before it counts as none. */
export const NOTIFICATION_AUDIENCE_TIMEOUT_MS = 5_000

/** Ids and people in one question; the centre asks a larger one in slices. */
export const NOTIFICATION_AUDIENCE_MAX_IDS = 500
export const NOTIFICATION_AUDIENCE_MAX_USERS = 500

/** Whether a `whoMaySee` call was stamped by the notification centre. */
export function isNotificationAudienceCaller(input: unknown): boolean {
  if (typeof input !== 'object' || input === null) return false
  return Reflect.get(input, 'callerAddonId') === NOTIFICATION_AUDIENCE_CALLER
}

export const NotificationAudienceInputSchema = z.object({
  /** What the notification is about: the provider's own ids. */
  ids: z.array(z.string().min(1).max(200)).min(1).max(NOTIFICATION_AUDIENCE_MAX_IDS),
  /** The people asked about: hub user ids. */
  userIds: z.array(z.string().min(1).max(200)).min(1).max(NOTIFICATION_AUDIENCE_MAX_USERS),
})
export type NotificationAudienceInput = z.infer<typeof NotificationAudienceInputSchema>

export const NotificationAudienceOutputSchema = z.object({
  /** Those of the input's people who may see EVERY id. Anybody left out may not. */
  userIds: z.array(z.string()),
})
export type NotificationAudienceOutput = z.infer<typeof NotificationAudienceOutputSchema>

export const notificationAudienceCapability = {
  name: 'notification-audience',
  scope: 'system',
  mode: 'collection',
  // Admin: the tier gates sessions and tokens, never addons. Only the notification centre calls it.
  methods: {
    /** Which of these people may see all of these ids. */
    whoMaySee: method(NotificationAudienceInputSchema, NotificationAudienceOutputSchema, {
      auth: 'admin',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.INTERNAL },
} as const satisfies CapabilityDefinition
export type INotificationAudienceProvider = InferProvider<typeof notificationAudienceCapability>
