import { z } from 'zod'
import {
  ArtifactIdSchema,
  ArtifactRefusalSchema,
  ArtifactRowSchema,
} from '../artifacts/artifact.js'
import { NotificationBlocksFieldSchema } from '../schemas/notification-blocks.js'
import { NotificationGlyphSchema, POST_BODY_MAX, PostMessageSchema } from './face.js'
import { GroupImageSchema } from './notifier-group.js'

/**
 * External posts to a notification group (planning#1259 S2.3b). A group is what an outside sender
 * (a CI hook, a monitoring tool) posts to; the post fans out to the group's members under their own
 * policies. These are the shapes the `notification-groups` cap and the core notifier share.
 */

/**
 * What a sender posts: a message (title, body, priority, https click link),
 * and optionally an image the hub fetches ONCE from a public https address (`imageUrl`, planning#1259
 * S2.5). The address is judged by the artifact store's import, never here: one list of refusals.
 * `blocks` are plain data the hub draws in the app (planning#1607), the same field an addon raises
 * with; every other member reads the body, or the blocks said as text when the body is empty.
 */
export const GroupMessageFieldsSchema = PostMessageSchema.extend({
  /** May be empty only beside `blocks`. */
  body: z.string().max(POST_BODY_MAX),
  imageUrl: z.string().min(1).max(2048).optional(),
  blocks: NotificationBlocksFieldSchema.optional(),
  /** Never drawn from this door. Read only to refuse a post that names it beside `blocks`. */
  content: z.unknown().optional(),
})

/** Whether a post has something to say: a body, or blocks to say as one. */
export function groupMessageSpeaks(message: {
  readonly body?: string | undefined
  readonly blocks?: unknown
}): boolean {
  return (message.body ?? '') !== '' || message.blocks !== undefined
}

export const GroupMessageSchema = GroupMessageFieldsSchema.refine(groupMessageSpeaks, {
  message: 'A post needs a body or blocks',
  path: ['body'],
})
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
  /**
   * The `dlv_` reference the member's push carried (an app member that took the post): it names
   * the post's row in the member owner's notification inbox, for the row's whole life.
   */
  ref: z.string().min(1).optional(),
})
export type GroupPostMemberOutcome = z.infer<typeof GroupPostMemberOutcomeSchema>

/**
 * The caller id the hub's public `POST /api/notify` stamps on a post it takes by magic code. The
 * provider honours a `magicCode` only from this caller (no person has the id), so a signed-in
 * client of the cap can never use the code path.
 */
export const GROUP_MAGIC_CODE_CALLER_ID = 'system:magic-code'

/** How a post reached the hub: a signed-in caller, a minted token, or the group's magic code. */
export const GROUP_POST_VIAS = ['session', 'token', 'magic-code'] as const
export const GroupPostViaSchema = z.enum(GROUP_POST_VIAS)
export type GroupPostVia = z.infer<typeof GroupPostViaSchema>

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
  /** Absent on a post written before the hub took tokens and magic codes: a signed-in caller. */
  via: GroupPostViaSchema.optional(),
  /** The image the post carried, kept in the artifact store; absent when it had none. */
  imageArtifactId: ArtifactIdSchema.optional(),
})
export type GroupPost = z.infer<typeof GroupPostSchema>

/** Why a post or a history read is refused; the code reaches the caller as `notification-group.<code>`. */
export const NOTIFICATION_GROUP_ERROR_CODES = [
  /** No such group, or it is not enabled. */
  'not-found',
  /** The caller is neither an administrator nor the owner of the group. */
  'not-allowed',
  'rate-limited',
  /** The magic code names no group (never issued, rotated away or revoked). */
  'bad-code',
  /** The post's `imageUrl` was refused; nothing was delivered and no history row was written. */
  'image-refused',
  /** The post's `blocks` do not hold; the reason and the place are in the error. Nothing was delivered. */
  'blocks-refused',
  /** The post names `content` beside `blocks`: one message has one drawing. */
  'content-and-blocks',
  /** A member of a personal group is not the owner's own target (another user's, a system target, unknown). */
  'member-not-owned',
  /** A member could not be checked because a notifier provider did not answer; nothing was saved. */
  'member-unverifiable',
  /** The owner already holds the most groups one owner may. */
  'limit-reached',
] as const
export type NotificationGroupErrorCode = (typeof NOTIFICATION_GROUP_ERROR_CODES)[number]

/** An uppercase `#RRGGBB`: the one spelling a preset's colour has. */
const PresetColorSchema = z.string().regex(/^#[0-9A-F]{6}$/)

/**
 * One entry of the look catalogue: a name and a colour, and optionally a glyph and an `imageUrl`.
 * A picked preset fills the colour and glyph; its image is fetched ONCE through `importImageUrl`
 * into the artifact store, so the catalogue carries a link and never image bytes.
 */
export const GroupLookPresetSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  glyph: NotificationGlyphSchema.optional(),
  color: PresetColorSchema,
  /** `service` for an outside product, `dominevo` for one of ours. */
  family: z.enum(['service', 'dominevo']),
  imageUrl: z.string().url().startsWith('https://').optional(),
})
export type GroupLookPreset = z.infer<typeof GroupLookPresetSchema>

/**
 * Why a group's look image was not stored or changed (planning#1259 S2.3c). A refusal is an answer
 * of the call, not an error: the artifact store's own reasons pass through, beside the group's.
 */
export const GroupImageRefusalSchema = z.enum([
  ...ArtifactRefusalSchema.options,
  /** The artifact store could not name a person to upload for. */
  'user-required',
  /** The group has no artifact image (none, or the legacy asset): there is nothing to re-crop. */
  'no-image',
  /** The named image is not an upload of THIS group. */
  'not-this-groups',
  /** The artifact named is the group's own derived square, not an original to cut from. */
  'derived-not-original',
])
export type GroupImageRefusal = z.infer<typeof GroupImageRefusalSchema>

/** The upload ticket for a group's image: `PUT /addon/artifacts/a/<path>` with the raw image. */
export const GroupImageUploadResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    ticket: z.string(),
    /** The path under the hub, relative to `/addon/artifacts/a/`. */
    path: z.string(),
    expiresAt: z.number(),
  }),
  z.object({ ok: z.literal(false), reason: GroupImageRefusalSchema }),
])
export type GroupImageUploadResult = z.infer<typeof GroupImageUploadResultSchema>

/** An imported image: the staged original (the row), to be cropped with `setImage`. */
export const GroupImageImportResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), artifact: ArtifactRowSchema }),
  z.object({
    ok: z.literal(false),
    reason: GroupImageRefusalSchema,
    detail: z.string().optional(),
  }),
])
export type GroupImageImportResult = z.infer<typeof GroupImageImportResultSchema>

/** The group's image after a set, re-crop or preset; `null` after a clear. */
export const GroupImageSetResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), image: GroupImageSchema.nullable() }),
  z.object({
    ok: z.literal(false),
    reason: GroupImageRefusalSchema,
    detail: z.string().optional(),
  }),
])
export type GroupImageSetResult = z.infer<typeof GroupImageSetResultSchema>

/** A group's magic code: the secret a sender without a token puts in `POST /api/notify`. */
export const GroupMagicCodeResultSchema = z.object({ code: z.string().min(1) })
export type GroupMagicCodeResult = z.infer<typeof GroupMagicCodeResultSchema>
