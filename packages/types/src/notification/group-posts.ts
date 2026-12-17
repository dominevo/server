import { z } from 'zod'
import { BucketColorSchema, BucketGlyphSchema, BucketMessageSchema } from './buckets.js'

/**
 * External posts to a notification group (planning#1259 S2.3b). A group is what an outside sender
 * (a CI hook, a monitoring tool) posts to; the post fans out to the group's members under their own
 * policies. These are the shapes the `notification-groups` cap and the core notifier share.
 */

/** What a sender posts: the same message a bucket takes (title, body, priority, https click link). */
export const GroupMessageSchema = BucketMessageSchema
export type GroupMessage = z.infer<typeof GroupMessageSchema>

/** How many members one post reached, and how many were left out or are still running. */
export const GroupSendSummarySchema = z.object({
  sent: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  /** A member that was skipped (muted, schedule, escalation not needed...). */
  skipped: z.number().int().nonnegative(),
  /** A member still running at the group's bound: its outcome is unknown, not a failure. */
  pending: z.number().int().nonnegative(),
})
export type GroupSendSummary = z.infer<typeof GroupSendSummarySchema>

/** What happened to one member of a post; `detail` is the skip reason or the error. */
export const GROUP_POST_MEMBER_STATUSES = ['sent', 'failed', 'skipped', 'pending'] as const
export const GroupPostMemberOutcomeSchema = z.object({
  targetId: z.string().min(1),
  status: z.enum(GROUP_POST_MEMBER_STATUSES),
  detail: z.string().optional(),
})
export type GroupPostMemberOutcome = z.infer<typeof GroupPostMemberOutcomeSchema>

/** One external post, as the core notifier keeps it for the history. */
export const GroupPostSchema = z.object({
  id: z.string().min(1),
  groupId: z.string().min(1),
  groupName: z.string(),
  senderUserId: z.string().min(1),
  title: z.string().optional(),
  body: z.string(),
  priority: z.number().int().min(1).max(5),
  createdAt: z.number(),
  members: z.array(GroupPostMemberOutcomeSchema),
})
export type GroupPost = z.infer<typeof GroupPostSchema>

/** Why a post or a history read is refused; the code reaches the caller as `notification-group.<code>`. */
export const NOTIFICATION_GROUP_ERROR_CODES = [
  /** No such group, or it is not enabled. */
  'not-found',
  /** Only an administrator posts to a group: groups are administrator-owned. */
  'not-allowed',
  'rate-limited',
] as const
export type NotificationGroupErrorCode = (typeof NOTIFICATION_GROUP_ERROR_CODES)[number]

/** One entry of the look catalogue: a name, a glyph and a colour. Images are a later slice. */
export const GroupLookPresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  glyph: BucketGlyphSchema,
  color: BucketColorSchema,
  /** `service` for an outside product, `dominevo` for one of ours. */
  family: z.enum(['service', 'dominevo']),
})
export type GroupLookPreset = z.infer<typeof GroupLookPresetSchema>
