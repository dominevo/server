/**
 * The notifiers of ONE person, as that person reads and writes them (planning#1600): the
 * `*OwnNotifier` methods of `notification-groups`. A write carries a name, the values of the form of
 * the notifier's kind and the switch; the hub decides who owns it and refuses a value the form does
 * not have. Every input is bounded: these methods are open to everybody who can sign in.
 */
import { z } from 'zod'

/** The addon whose instances are the notifiers a person can add. */
export const NOTIFIERS_ADDON_ID = 'notifiers'
/** The most notifiers of their own one person may have. */
export const OWN_NOTIFIERS_MAX = 50
const NAME_MAX = 60
const ID_MAX = 200
const SETTING_KEY_MAX = 60
/** Everything a person types into one notifier, as JSON text. */
const SETTINGS_TEXT_MAX = 16_384

const NotifierIdSchema = z.string().min(1).max(ID_MAX)
const NotifierNameSchema = z.string().trim().min(1).max(NAME_MAX)

/** The values of the kind's form, by field. Which fields there are is the kind's: the hub checks it. */
export const OwnNotifierSettingsSchema = z
  .record(z.string().min(1).max(SETTING_KEY_MAX), z.unknown())
  .refine((settings) => JSON.stringify(settings).length <= SETTINGS_TEXT_MAX, {
    message: 'too long',
  })
export type OwnNotifierSettings = z.infer<typeof OwnNotifierSettingsSchema>

export const CreateOwnNotifierInputSchema = z.strictObject({
  name: NotifierNameSchema,
  /** One of the kinds the notifiers addon offers; it never changes afterwards. */
  kind: z.string().min(1).max(ID_MAX),
  settings: OwnNotifierSettingsSchema,
  /** Absent is on. */
  enabled: z.boolean().optional(),
})
export type CreateOwnNotifierInput = z.infer<typeof CreateOwnNotifierInputSchema>

export const UpdateOwnNotifierInputSchema = z.strictObject({
  notifierId: NotifierIdSchema,
  name: NotifierNameSchema.optional(),
  /** Only the values that change; a secret left out stays. */
  settings: OwnNotifierSettingsSchema.optional(),
  enabled: z.boolean().optional(),
})
export type UpdateOwnNotifierInput = z.infer<typeof UpdateOwnNotifierInputSchema>

export const OwnNotifierRefSchema = z.strictObject({ notifierId: NotifierIdSchema })
export type OwnNotifierRef = z.infer<typeof OwnNotifierRefSchema>

/**
 * One of the person's own notifiers. A secret in `settings` is shown as set or not, never its value.
 * What an administrator set and the person may not change, an address above all, is named in `hidden`
 * and not shown.
 */
export const OwnNotifierSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  enabled: z.boolean(),
  settings: z.record(z.string(), z.unknown()),
  hidden: z.array(z.string()),
  /** The form keys the caller may change on this one. */
  editable: z.array(z.string()),
})
export type OwnNotifier = z.infer<typeof OwnNotifierSchema>

/** `untestable`: the kind has no test. */
export const OwnNotifierTestResultSchema = z.object({
  outcome: z.enum(['delivered', 'failed', 'untestable']),
  /** Why it failed, in one of a few fixed words. */
  reason: z.enum(['refused', 'timed-out', 'not-delivered']).optional(),
  /** What the remote side said: for an administrator only. */
  error: z.string().optional(),
})
export type OwnNotifierTestResult = z.infer<typeof OwnNotifierTestResultSchema>
