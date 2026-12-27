import { z } from 'zod'
import { ArtifactIdSchema } from '../artifacts/artifact.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { NotificationKeepInFrontSchema } from '../notification/keep-in-front.js'
import { NotificationAskChoiceIdSchema } from '../schemas/notification-ask.js'
import { NotificationBlocksFieldSchema } from '../schemas/notification-blocks.js'
import {
  type NotificationContentDraft,
  NotificationContentRefusalSchema,
} from '../schemas/notification-content.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import { NotificationActionIconSchema } from './notification-output.cap.js'

/**
 * `notification-send` — the door an installed addon raises its own notification through
 * (planning#1504): a message for named people, with its own text, that rides the notification
 * centre's outbox (retry, snooze, mute, history) without a rule or a device behind it.
 *
 * WHO raises is the transport's `callerAddonId` stamp, never a field of the input (the cap is in
 * `CALLER_STAMPED_CAPABILITIES` and `ADDON_KEYED_CAPS`). A call without a stamp is answered
 * `refused: caller-required` for every recipient. Every field that has a fallback is `.optional()`,
 * never `.default()`: a default does not run on the addon path.
 *
 * Provider: `pipeline-analytics` (it owns the outbox).
 */

/** One person or one target the notification is for. */
export const NotificationSendRecipientSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('target'),
    targetId: z.string().min(1),
  }),
  /**
   * That user's personal devices: the app on their phones and tablets. Any other target they own
   * (a group, a speaker, an e-mail, a messaging target) is reached only as a `target`.
   */
  z.object({ kind: z.literal('user'), userId: z.string().min(1) }),
])
export type NotificationSendRecipient = z.infer<typeof NotificationSendRecipientSchema>

export const NotificationSendTranslationSchema = z.object({
  title: z.string().min(1).max(200),
  body: z.string().max(4000),
  /** The blocks in this language; absent = the raise's own. */
  blocks: NotificationBlocksFieldSchema.optional(),
})

/** Where a tap on the notification lands: an app screen, or a web address. */
export const NotificationSendOpenSchema = z.union([
  z.object({ app: z.string().min(1), target: z.string().min(1) }),
  z.object({ url: z.string().min(1) }),
])

export const NotificationSendMediaTypeSchema = z.enum(['image', 'gif', 'video', 'audio'])

export const NotificationSendMediaSchema = z.object({
  artifactId: ArtifactIdSchema,
  mediaType: NotificationSendMediaTypeSchema,
})

/** `alarm` is not offered: it bypasses snooze. */
export const NotificationSendCategorySchema = z.enum(['home', 'media', 'system'])

/**
 * The draft of the notification's content (tree, data, and the questions of an `ask` block). The
 * cap only checks that it is an object: `judgeNotificationContent` must BOUND a draft before
 * anything parses it whole, and it is the one judge. A draft it refuses refuses the raise.
 */
const NotificationRaiseContentSchema = z.custom<NotificationContentDraft>(
  (value) => typeof value === 'object' && value !== null && !Array.isArray(value),
  { message: 'content must be an object' },
)

/** The most choices one raised notification offers. */
export const NOTIFICATION_RAISE_MAX_CHOICES = 3

/**
 * What a choice button carries in a push in place of a link: this prefix, then the choice id. The
 * app posts it to the hub's action route with its device credential.
 */
export const NOTIFICATION_CHOICE_CODE_PREFIX = 'c.'

/**
 * One choice a raised notification offers as a button ("In 1 hour"). The label is the addon's own
 * word, already in the person's language: `translations` does not cover it.
 */
export const NotificationRaiseChoiceSchema = z.object({
  /** The addon's own id for the choice: what `notification-answers.deliver` names as `choiceId`. */
  id: NotificationAskChoiceIdSchema,
  label: z
    .string()
    .min(1)
    .max(24)
    .refine((value) => value.trim().length > 0, { message: 'blank' }),
  icon: NotificationActionIconSchema.optional(),
})
export type NotificationRaiseChoice = z.infer<typeof NotificationRaiseChoiceSchema>

/** What a raise is about: ids of the raising addon's own things. The hub never reads them. */
export const NOTIFICATION_RAISE_MAX_SUBJECT_IDS = 50
export const NotificationRaiseSubjectSchema = z.object({
  ids: z.array(z.string().min(1).max(200)).min(1).max(NOTIFICATION_RAISE_MAX_SUBJECT_IDS),
})
export type NotificationRaiseSubject = z.infer<typeof NotificationRaiseSubjectSchema>

export const NotificationRaiseInputSchema = z.object({
  /** The caller's own key for this occurrence: raising it again answers `duplicate`. */
  occurrenceKey: z.string().min(1).max(200),
  recipients: z.array(NotificationSendRecipientSchema).min(1).max(20),
  /** Stored literally: a `{{placeholder}}` is never evaluated. */
  title: z.string().min(1).max(200),
  body: z.string().max(4000),
  /** Per locale; the centre picks the hub language, else `title` / `body`. */
  translations: z.record(z.string().min(2).max(35), NotificationSendTranslationSchema).optional(),
  category: NotificationSendCategorySchema.optional(),
  open: NotificationSendOpenSchema.optional(),
  media: z.array(NotificationSendMediaSchema).max(4).optional(),
  /**
   * 1..5, absent = 3. A notification that tells of a DANGER must say 4 or 5: under that it arrives
   * without a sound on a phone where another one is kept in front (D1278).
   */
  priority: z.number().int().min(1).max(5).optional(),
  /** Keep it in front on a phone: the others arrive there without a sound meanwhile. Absent = no. */
  keepInFront: NotificationKeepInFrontSchema.optional(),
  /** Epoch ms, at most 24 h ahead: hold the notification until then. */
  notBefore: z.number().int().optional(),
  /** Epoch ms: a notification that would leave later is not sent. Absent = due time + 24 h. */
  notAfter: z.number().int().optional(),
  /**
   * What the expanded notification shows, frozen now. The words of `title` and `body` must stand
   * on their own: a phone that cannot draw the content shows only those.
   */
  content: NotificationRaiseContentSchema.optional(),
  /**
   * What the expanded notification shows, as plain data (a list of sections and rows) the hub draws:
   * nothing to lay out. Not with `content` (`content-and-blocks`); a refusal is `content-refused`.
   * With an empty `body` the hub says the blocks as text instead. A centre that does not know this
   * field drops it (`getSupport().blocks`): a sender that must be read there writes its body.
   */
  blocks: NotificationBlocksFieldSchema.optional(),
  /**
   * The body only says over again what `blocks` or `content` draw (a digest and its list). A phone
   * that draws them does not show it once the notification is opened; closed, it shows the first
   * rows of the blocks and the total, as it does for an empty `body`, or the body itself beside a
   * `content`. Every other destination gets the body. Absent = the body is a text of its own and is
   * always shown as it is.
   */
  bodyRepeatsContent: z.boolean().optional(),
  /**
   * Buttons under the notification, frozen now. Only the person's own app shows them; every other
   * target, and a group, gets the notification without them, so `title` and `body` must stand
   * alone here too. One choice per person and occurrence stands: the first one tapped. It reaches
   * the addon through `notification-answers.deliver` with kind `choice`. Two choices with the same
   * id refuse the raise (`bad-choices`).
   */
  choices: z
    .array(NotificationRaiseChoiceSchema)
    .min(1)
    .max(NOTIFICATION_RAISE_MAX_CHOICES)
    .optional(),
  /**
   * What the notification is about, by the caller's own ids. At every send the centre asks the
   * calling addon (`notification-audience.whoMaySee`) who may see ALL of them, and nobody else
   * gets it. An addon that provides that cap MUST send a subject: without one nobody is notified.
   * One that states a subject without providing the cap reaches nobody either. A centre that does
   * not know this field sends to everybody: raise through `raiseAboutSubject`, never directly.
   */
  subject: NotificationRaiseSubjectSchema.optional(),
})
export type NotificationRaiseInput = z.infer<typeof NotificationRaiseInputSchema>

export const NotificationRaiseRefusedReasonSchema = z.enum([
  'caller-required',
  'unknown-target',
  'target-disabled',
  'no-target',
  'too-late',
  'too-early',
  'bad-open',
  'media-unavailable',
  'media-not-yours',
  'media-not-readable',
  'rate-limited',
  /** The content draft, or the blocks, were refused by their judge; nothing was stored. See `contentRefusal`. */
  'content-refused',
  /** Both `content` and `blocks`: one of them draws the notification; nothing was stored. */
  'content-and-blocks',
  /** Two choices share an id; nothing was stored. */
  'bad-choices',
])
export type NotificationRaiseRefusedReason = z.infer<typeof NotificationRaiseRefusedReasonSchema>

/** Why the judge refused a content draft: its word, and where (a path or a word, never a value). */
export const NotificationRaiseContentRefusalSchema = z.object({
  reason: NotificationContentRefusalSchema,
  detail: z.string().optional(),
})
export type NotificationRaiseContentRefusal = z.infer<typeof NotificationRaiseContentRefusalSchema>

/**
 * The answers, in the input's order (`recipient` is the index of the recipient answered). A
 * `target` recipient gets one; a `user` recipient gets one per enabled personal device of that
 * person, or a single `refused: no-target`.
 */
export const NotificationRaiseResultSchema = z.discriminatedUnion('status', [
  z.object({
    recipient: z.number().int().nonnegative(),
    targetId: z.string().optional(),
    status: z.literal('queued'),
    deliveryId: z.string(),
  }),
  z.object({
    recipient: z.number().int().nonnegative(),
    targetId: z.string().optional(),
    status: z.literal('duplicate'),
    deliveryId: z.string(),
  }),
  z.object({
    recipient: z.number().int().nonnegative(),
    targetId: z.string().optional(),
    status: z.literal('refused'),
    reason: NotificationRaiseRefusedReasonSchema,
    retryAfterMs: z.number().int().nonnegative().optional(),
    /** Present with `content-refused`. */
    contentRefusal: NotificationRaiseContentRefusalSchema.optional(),
  }),
  /** Not stored: raise again. */
  z.object({
    recipient: z.number().int().nonnegative(),
    targetId: z.string().optional(),
    status: z.literal('failed'),
    error: z.string(),
  }),
])
export type NotificationRaiseResult = z.infer<typeof NotificationRaiseResultSchema>

export const NotificationRaiseOutputSchema = z.object({
  results: z.array(NotificationRaiseResultSchema),
})
export type NotificationRaiseOutput = z.infer<typeof NotificationRaiseOutputSchema>

export const NotificationCancelInputSchema = z.object({
  /** The caller's own keys; another addon's key is answered `not-found`. */
  occurrenceKeys: z.array(z.string().min(1).max(200)).min(1).max(100),
})
export type NotificationCancelInput = z.infer<typeof NotificationCancelInputSchema>

export const NotificationCancelStatusSchema = z.enum([
  'cancelled',
  'already-sent',
  'sending',
  'not-found',
  'failed',
])
export type NotificationCancelStatus = z.infer<typeof NotificationCancelStatusSchema>

export const NotificationCancelOutputSchema = z.object({
  results: z.array(
    z.object({
      occurrenceKey: z.string(),
      status: NotificationCancelStatusSchema,
      /** How many outbox rows the key covered. */
      rows: z.number().int().nonnegative(),
    }),
  ),
})
export type NotificationCancelOutput = z.infer<typeof NotificationCancelOutputSchema>

/**
 * What the running centre honours of a raise. An older centre drops a field it does not know
 * without a word, so a caller for whom the field matters asks first. A centre older than this
 * method fails the call: that is a no.
 */
export const NotificationSendSupportSchema = z.object({
  /** It asks `notification-audience` who may see `subject` before every send. */
  subject: z.boolean(),
  /** It draws `blocks`. Absent = a centre from before them. */
  blocks: z.boolean().optional(),
})
export type NotificationSendSupport = z.infer<typeof NotificationSendSupportSchema>

/**
 * The content of a push the core notifier makes itself (a post into a group): its blocks, and the
 * `dlv_` reference each person's push will carry.
 */
export const NotificationKeepContentInputSchema = z.object({
  /** One content is kept per id. */
  deliveryId: z.string().min(1).max(200),
  blocks: NotificationBlocksFieldSchema,
  refs: z
    .array(z.object({ ref: z.string().min(1), ownerUserId: z.string().min(1) }))
    .min(1)
    .max(500),
})
export type NotificationKeepContentInput = z.infer<typeof NotificationKeepContentInputSchema>

/** Whether `content/<ref>` opens. When it does not, the push goes with its title and text. */
export const NotificationKeepContentOutputSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true) }),
  z.object({
    ok: z.literal(false),
    /** The blocks' own refusal; `not-allowed`: not the core notifier; `not-kept`: not stored. */
    reason: z.enum([...NotificationContentRefusalSchema.options, 'not-allowed', 'not-kept']),
    detail: z.string().optional(),
  }),
])
export type NotificationKeepContentOutput = z.infer<typeof NotificationKeepContentOutputSchema>

export const notificationSendCapability = {
  name: 'notification-send',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /**
     * Raise one notification for named recipients. Every recipient gets its own answer;
     * the caller is the transport's stamp (an unstamped call is `refused: caller-required`).
     */
    raise: method(NotificationRaiseInputSchema, NotificationRaiseOutputSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** What this centre honours of a raise. Raise with a `subject` through `raiseAboutSubject`. */
    getSupport: method(z.object({}), NotificationSendSupportSchema, { auth: 'admin' }),
    /** Cancel the caller's own not-yet-sent notifications by occurrence key. */
    cancel: method(NotificationCancelInputSchema, NotificationCancelOutputSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /**
     * Keep the drawn blocks of a push made outside this centre, served under the references that
     * push carries. Taken only from the core notifier (its stamp): it says whose each one is.
     */
    keepContent: method(NotificationKeepContentInputSchema, NotificationKeepContentOutputSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition
export type INotificationSendProvider = InferProvider<typeof notificationSendCapability>
