import { z } from 'zod'
import {
  BucketColorSchema,
  BucketGlyphSchema,
  BucketGrantsSchema,
  BucketMessageSchema,
  BucketNameSchema,
  BucketSendSummarySchema,
  BucketViewSchema,
  BUCKET_CUSTOM_NAME_MAX,
} from '../notification/buckets.js'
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
  muted: z.boolean().optional(),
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

export const NOTIFICATION_BUCKET_ERROR_CODES = [
  'not-found',
  'not-allowed',
  'system-bucket',
  'rate-limited',
] as const

export const notificationBucketsCapability = {
  name: 'notification-buckets',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** The buckets the caller owns, is granted, or receives as a system bucket, with their own mute and name. */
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
    /** Rename, change the glyph or the grants of a bucket the caller manages. */
    update: method(NotificationBucketUpdateInputSchema, BucketViewSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /** Delete a bucket the caller manages. A system bucket is refused. */
    delete: method(NotificationBucketIdInputSchema, z.object({ deleted: z.literal(true) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'delete',
      caller: 'required',
    }),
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
