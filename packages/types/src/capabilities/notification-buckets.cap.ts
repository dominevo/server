import { z } from 'zod'
import {
  BucketColorSchema,
  BucketGlyphSchema,
  BucketGrantsSchema,
  BucketMessageSchema,
  BucketNameSchema,
  BucketPostViewSchema,
  BucketSendSummarySchema,
  BucketViewSchema,
  BUCKET_CUSTOM_NAME_MAX,
} from '../notification/buckets.js'
import { MuteInputSchema } from '../notification/mute.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `notification-buckets` — the named audiences a notification can be addressed to (planning#1042).
 * Every method keys on the caller: a person sees the buckets they own, are granted or receive as a
 * system bucket, and changes only what they manage. The fan-out to phones is the `dominevo-bucket`
 * target of `notification-output`, served by the same addon.
 */

export const NotificationBucketIdInputSchema = z.object({ id: z.string().min(1) })

export const NotificationBucketCreateInputSchema = z.object({
  name: BucketNameSchema,
  glyph: BucketGlyphSchema,
  /** `#RRGGBB`; absent = the default colour. */
  color: BucketColorSchema.optional(),
  grants: BucketGrantsSchema.optional(),
})
export type NotificationBucketCreateInput = z.infer<typeof NotificationBucketCreateInputSchema>

export const NotificationBucketUpdateInputSchema = z.object({
  id: z.string().min(1),
  name: BucketNameSchema.optional(),
  glyph: BucketGlyphSchema.optional(),
  color: BucketColorSchema.optional(),
  /** Replaces the whole list; absent keeps it. A system bucket's grants are never changed. */
  grants: BucketGrantsSchema.optional(),
})
export type NotificationBucketUpdateInput = z.infer<typeof NotificationBucketUpdateInputSchema>

export const NotificationBucketSetMyStateInputSchema = z.object({
  id: z.string().min(1),
  /** Legacy alias of `mute`: true is forever, false is off. `mute` wins when both are given. */
  muted: z.boolean().optional(),
  /** Absent keeps the mute. "Until tomorrow" is the client's to compute: it knows the timezone. */
  mute: MuteInputSchema.optional(),
  /** Absent keeps it; null clears it. */
  customName: z.string().trim().min(1).max(BUCKET_CUSTOM_NAME_MAX).nullable().optional(),
})
export type NotificationBucketSetMyStateInput = z.infer<
  typeof NotificationBucketSetMyStateInputSchema
>

export const NotificationBucketSendMessageInputSchema = z.object({
  id: z.string().min(1),
  message: BucketMessageSchema,
})
export type NotificationBucketSendMessageInput = z.infer<
  typeof NotificationBucketSendMessageInputSchema
>

export const NotificationBucketUsableInputSchema = z.object({
  /** Another user's id; honoured for an administrator or an in-process caller only. */
  userId: z.string().min(1).optional(),
})

export const NotificationBucketHistoryInputSchema = z.object({
  /** Another user's id; honoured for an administrator or an in-process caller only. */
  userId: z.string().min(1).optional(),
  /** Every user's posts: an administrator or an in-process caller only. */
  all: z.boolean().optional(),
  since: z.number().optional(),
  until: z.number().optional(),
  limit: z.number().int().min(1).max(200).default(100),
})

/** What an image is set on: a bucket, or a notifier group (planning#1281). */
export const NotificationBucketImageTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('bucket'), id: z.string().min(1) }),
  z.object({ kind: z.literal('group'), id: z.string().min(1) }),
])
export type NotificationBucketImageTarget = z.infer<typeof NotificationBucketImageTargetSchema>

export const NotificationBucketImageTargetInputSchema = z.object({
  target: NotificationBucketImageTargetSchema,
})

export const NotificationBucketImageUploadSchema = z.object({
  /** The root-relative route the PNG is PUT to, once, with the caller's own session. */
  path: z.string(),
  /** Epoch ms after which the ticket in the path is no longer taken. */
  expiresAt: z.number(),
  /** The largest body the route takes. */
  maxBytes: z.number().int().positive(),
})

export const NOTIFICATION_BUCKET_ERROR_CODES = [
  'not-found',
  'not-allowed',
  'system-bucket',
  'rate-limited',
  /** A grant to every user (`'*'`) is for an administrator. */
  'everyone-admin-only',
  /** Only the owner or an administrator changes who a bucket is shared with. */
  'grants-owner-only',
  /** A grant names a user who does not exist. */
  'unknown-user',
  /** A user bucket cannot be named like a system one. */
  'name-reserved',
  /** The owner already has the most buckets one person may own. */
  'too-many-buckets',
  /** A timed mute must end in the future, within 366 days. */
  'invalid-mute',
  /** The hub gave the provider no data plane: an image cannot be uploaded or served. */
  'images-unavailable',
] as const

export const notificationBucketsCapability = {
  name: 'notification-buckets',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /**
     * The buckets the caller owns, is granted, or receives as a system bucket (an administrator
     * too: another person's private bucket is not listed), with their own mute and name. The
     * grants are carried only when the caller manages the bucket; otherwise just their own.
     */
    list: method(z.object({}), z.object({ buckets: z.array(BucketViewSchema) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /** Make a bucket the caller owns, optionally shared with grants. */
    create: method(NotificationBucketCreateInputSchema, BucketViewSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /**
     * Rename, change the glyph or colour of a bucket the caller manages. Only its owner or an
     * administrator changes the grants, and a grant to every user (`'*'`) is for an administrator.
     */
    update: method(NotificationBucketUpdateInputSchema, BucketViewSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /** Delete a bucket. Only its owner or an administrator may; a system bucket is refused. */
    delete: method(NotificationBucketIdInputSchema, z.object({ deleted: z.literal(true) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'delete',
      caller: 'required',
    }),
    /**
     * Set the image of a bucket the caller manages, or of a group (an administrator). The PNG never
     * rides this call: it answers a one-shot upload path, and the bytes are PUT there with the
     * caller's own session (at most 512 KB, a real PNG). The upload names the image and sets it.
     */
    requestImageUpload: method(
      NotificationBucketImageTargetInputSchema,
      NotificationBucketImageUploadSchema,
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'mutation',
        access: 'create',
        caller: 'required',
      },
    ),
    /** Remove the image of a bucket the caller manages, or of a group (an administrator): the glyph shows again. */
    clearImage: method(
      NotificationBucketImageTargetInputSchema,
      z.object({ cleared: z.literal(true) }),
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'mutation',
        access: 'create',
        caller: 'required',
      },
    ),
    /** The caller's own mute and display name for one bucket they can see. */
    setMyState: method(NotificationBucketSetMyStateInputSchema, BucketViewSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /** Post a message to a bucket the caller manages: it reaches every recipient who has not muted it. */
    sendMessage: method(NotificationBucketSendMessageInputSchema, BucketSendSummarySchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /**
     * The external posts the caller may read: the ones they sent or received, with their own
     * outcome; every post and every recipient's outcome for an administrator.
     */
    history: method(
      NotificationBucketHistoryInputSchema,
      z.object({ posts: z.array(BucketPostViewSchema) }),
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'query',
        caller: 'required',
        systemCaller: true,
      },
    ),
    /**
     * The bucket ids, and their notification target ids, that REACH a user: the ones they own, are
     * granted or receive as a system bucket. Not the ones they may post to (`usableBy`): this is who
     * a delivery to the bucket went to, so a member reads it in their own history.
     */
    receivedBy: method(
      NotificationBucketUsableInputSchema,
      z.object({ bucketIds: z.array(z.string()), targetIds: z.array(z.string()) }),
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'query',
        caller: 'required',
        systemCaller: true,
      },
    ),
    /** The bucket ids, and their notification target ids, a user may address a rule to. */
    usableBy: method(
      NotificationBucketUsableInputSchema,
      z.object({ bucketIds: z.array(z.string()), targetIds: z.array(z.string()) }),
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'query',
        caller: 'required',
        systemCaller: true,
      },
    ),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition
export type INotificationBucketsProvider = InferProvider<typeof notificationBucketsCapability>
