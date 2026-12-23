import { z } from 'zod'
import { LocaleSchema } from '../i18n/locales.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'
import {
  NC_OWN_HISTORY_LIMIT_DEFAULT,
  NC_OWN_HISTORY_LIMIT_MAX,
  NC_OWN_HISTORY_SEARCH_MAX,
  NcOwnHistoryEntrySchema,
  NcOwnHistoryResultSchema,
} from './notification-rules.cap.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

export const NotificationOwnHistoryInputSchema = z.object({
  cursor: z.string().min(1).max(256).optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(NC_OWN_HISTORY_LIMIT_MAX)
    .default(NC_OWN_HISTORY_LIMIT_DEFAULT),
  locale: LocaleSchema.optional(),
  ifChangedSince: z.string().min(1).max(128).optional(),
  /** Only what reached the person through this notifier group. */
  groupId: z.string().min(1).optional(),
  /** Only what the person has not read. */
  unread: z.literal(true).optional(),
  /** Only what carries at least one media item. */
  withMedia: z.literal(true).optional(),
  /** Only priority 5. */
  critical: z.literal(true).optional(),
  /** Title and body, case- and accent-insensitive. */
  search: z.string().min(1).max(NC_OWN_HISTORY_SEARCH_MAX).optional(),
  /** Inclusive bounds of the fire time, epoch ms. */
  since: z.number().optional(),
  until: z.number().optional(),
  /** Absent = newest first. */
  order: z.enum(['newest', 'oldest']).optional(),
})
export type NotificationOwnHistoryInput = z.infer<typeof NotificationOwnHistoryInputSchema>

/** The most ids one mark or delete names. */
export const NC_OWN_INBOX_IDS_MAX = 200
const OwnIdsSchema = z.array(z.string().min(1).max(64)).min(1).max(NC_OWN_INBOX_IDS_MAX)

export const NotificationOwnUnreadResultSchema = z.object({
  /** Every unread notification of the person, whatever group it came through. */
  total: z.number().int().nonnegative(),
  /** Every group the person is a member of now, zero included. */
  groups: z.array(
    z.object({
      groupId: z.string().min(1),
      name: z.string(),
      unread: z.number().int().nonnegative(),
    }),
  ),
})
export type NotificationOwnUnreadResult = z.infer<typeof NotificationOwnUnreadResultSchema>

/** Exactly one selector; `read: false` (mark unread) only names ids. */
export const NotificationMarkOwnReadInputSchema = z
  .object({
    ids: OwnIdsSchema.optional(),
    groupId: z.string().min(1).optional(),
    all: z.literal(true).optional(),
    read: z.boolean(),
  })
  .refine(
    (input) =>
      [input.ids, input.groupId, input.all].filter((selector) => selector !== undefined).length ===
      1,
    { message: 'Name exactly one of ids, groupId and all' },
  )
  .refine((input) => input.read || input.ids !== undefined, {
    message: 'Marking unread names ids',
  })
export type NotificationMarkOwnReadInput = z.infer<typeof NotificationMarkOwnReadInputSchema>

export const NotificationMarkOwnReadResultSchema = z.object({
  /** How many notifications changed state. */
  updated: z.number().int().nonnegative(),
  /** The ids that are not the caller's, or are already gone. */
  notFound: z.array(z.string()),
})
export type NotificationMarkOwnReadResult = z.infer<typeof NotificationMarkOwnReadResultSchema>

export const NotificationDeleteOwnInputSchema = z.object({ ids: OwnIdsSchema })
export type NotificationDeleteOwnInput = z.infer<typeof NotificationDeleteOwnInputSchema>
export const NotificationDeleteOwnResultSchema = z.object({
  deleted: z.number().int().nonnegative(),
  notFound: z.array(z.string()),
})
export type NotificationDeleteOwnResult = z.infer<typeof NotificationDeleteOwnResultSchema>

/** One entry by its id, or by the `dlv_` reference a push named. */
export const NotificationGetOwnEntryInputSchema = z
  .object({
    id: z.string().min(1).max(64).optional(),
    ref: z.string().min(1).max(128).optional(),
  })
  .refine((input) => (input.id === undefined) !== (input.ref === undefined), {
    message: 'Name the entry by id or by ref, not both and not neither',
  })
export type NotificationGetOwnEntryInput = z.infer<typeof NotificationGetOwnEntryInputSchema>
export const NotificationGetOwnEntryResultSchema = z.object({
  entry: NcOwnHistoryEntrySchema.nullable(),
})
export type NotificationGetOwnEntryResult = z.infer<typeof NotificationGetOwnEntryResultSchema>

/** The most tracks one text read names (one page of a timeline). */
export const NC_OWN_TRACK_TEXTS_MAX = 200

/** The caller's own notification texts for some tracks of one camera. */
export const NotificationGetOwnTrackTextsInputSchema = z.object({
  deviceId: z.number().int().positive(),
  trackIds: z.array(z.string().min(1).max(128)).min(1).max(NC_OWN_TRACK_TEXTS_MAX),
})
export type NotificationGetOwnTrackTextsInput = z.infer<
  typeof NotificationGetOwnTrackTextsInputSchema
>
export const NotificationOwnTrackTextSchema = z.object({
  trackId: z.string().min(1),
  /** The words as they were SENT to the caller (the newest notification of the track). */
  title: z.string(),
  body: z.string(),
  /** Fire time of that notification, epoch ms. */
  createdAt: z.number(),
  /** The caller's inbox row id: what `getOwnEntry` opens. */
  id: z.string().min(1),
})
export const NotificationGetOwnTrackTextsResultSchema = z.object({
  /** One item per track the caller has a notification for; a track without one is absent. */
  items: z.array(NotificationOwnTrackTextSchema),
})
export type NotificationGetOwnTrackTextsResult = z.infer<
  typeof NotificationGetOwnTrackTextsResultSchema
>

/**
 * `notification-own-history` (planning#1344, #1426) — a PERSON's notification inbox: what they were
 * sent, whether they read it, and what they removed.
 *
 * It is a capability of its own so that exactly this can be handed to a person's credential (an
 * app session, a phone or a watch minted for them): a capability scope reaches every method of its
 * cap, and the rules cap's other reads are not a person's to hand on. The writes here
 * (`markOwnRead`, `deleteOwn`) act ONLY on the caller's own copy, so a credential that holds the
 * cap can change nothing of anyone else's, nor of the delivery record the administrators read.
 *
 * Whose inbox is never an input: it is the caller the hub stamped (a session, or the person a
 * credential was minted for), so another person's rows are unreachable by construction, an id that
 * is not the caller's is `not found` (never `forbidden`), and an administrator reads their own like
 * anyone else.
 *
 * What is in it: one entry per notification the person was sent, however many of their devices it
 * reached, kept 35 days (and the newest 5000), plus the posts made to a notifier group they belong
 * to. A row folded into a group summary, replaced by another rule, still pending, dead or
 * suppressed is not listed. Leaving a group keeps what already arrived through it.
 */
export const notificationOwnHistoryCapability = {
  name: 'notification-own-history',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /**
     * `ifChangedSince` is the `revision` of the last answer: while the page would read the same,
     * the answer is `{ unchanged: true }`. `title` and `body` are the words as they were SENT
     * (frozen at delivery, in the hub's notification language); `locale` is part of the
     * revision, and no stored text is rewritten into it.
     */
    getOwnHistory: method(NotificationOwnHistoryInputSchema, NcOwnHistoryResultSchema, {
      auth: 'protected',
      kind: 'query',
      caller: 'required',
      role: 'baseline',
    }),
    /** How many notifications the person has not read, in all and per group they are in now. */
    getOwnUnread: method(z.object({}), NotificationOwnUnreadResultSchema, {
      auth: 'protected',
      kind: 'query',
      caller: 'required',
      role: 'baseline',
    }),
    /** Mark the person's own notifications read (or, by ids, unread). An id that is not theirs is `notFound`. */
    markOwnRead: method(NotificationMarkOwnReadInputSchema, NotificationMarkOwnReadResultSchema, {
      auth: 'protected',
      kind: 'mutation',
      caller: 'required',
      role: 'baseline',
    }),
    /** Remove notifications from the person's own history. It stays removed. */
    deleteOwn: method(NotificationDeleteOwnInputSchema, NotificationDeleteOwnResultSchema, {
      auth: 'protected',
      kind: 'mutation',
      caller: 'required',
      role: 'baseline',
    }),
    /** One of the person's notifications, or `null`; the detail a push opens by its `dlv_` reference. */
    getOwnEntry: method(NotificationGetOwnEntryInputSchema, NotificationGetOwnEntryResultSchema, {
      auth: 'protected',
      kind: 'query',
      caller: 'required',
      role: 'baseline',
    }),
    /**
     * What the caller was told about some tracks of one camera, for the viewer timeline: ONLY the
     * caller's own inbox is read (never another person's text), in one bounded read however many
     * tracks are named. A read that fails throws, it never answers an empty list.
     */
    getOwnTrackTexts: method(
      NotificationGetOwnTrackTextsInputSchema,
      NotificationGetOwnTrackTextsResultSchema,
      { auth: 'protected', kind: 'query', caller: 'required', role: 'baseline' },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition
export type INotificationOwnHistoryProvider = InferProvider<typeof notificationOwnHistoryCapability>
