import { z } from 'zod'
import {
  GroupImageImportResultSchema,
  GroupImageSetResultSchema,
  GroupImageUploadResultSchema,
  GroupMagicCodeResultSchema,
  GroupMessageSchema,
  GroupPostViaSchema,
  GroupLookPresetSchema,
  GroupPostSchema,
  GroupSendSummarySchema,
} from '../notification/group-posts.js'
import { ArtifactIdSchema } from '../artifacts/artifact.js'
import { GroupImageCropSchema } from '../notification/notifier-group.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `notification-groups` — what an outside sender does with a notifier group (planning#1259 S2.3b):
 * post to it, read what was posted, and pick a look. The group itself is a `notification-output`
 * target of the core notifier; this cap is its external-post surface and the editor of its look
 * image (S2.3c: the image is an artifact, never base64 on a method, D613). Groups are administrator
 * owned, so posting and reading history are administrator calls (a token minted for an
 * administrator, or an in-process caller).
 */

/**
 * Exactly one of `groupId` and `magicCode` names the group. A `magicCode` is honoured only for the
 * hub's own public route (the provider refuses it from anyone else); `via` is the hub route's
 * statement of how the post arrived, kept in the history (it grants nothing).
 */
export const NotificationGroupPostInputSchema = z
  .object({
    groupId: z.string().min(1).optional(),
    magicCode: z.string().min(1).max(256).optional(),
    via: GroupPostViaSchema.optional(),
    message: GroupMessageSchema,
  })
  .refine((input) => (input.groupId === undefined) !== (input.magicCode === undefined), {
    message: 'Name the group by groupId or by magicCode, not both and not neither',
  })
export type NotificationGroupPostInput = z.infer<typeof NotificationGroupPostInputSchema>

export const NotificationGroupHistoryInputSchema = z.object({
  /** Only this group's posts; absent = every group's. */
  groupId: z.string().min(1).optional(),
  since: z.number().optional(),
  until: z.number().optional(),
  limit: z.number().int().min(1).max(200).default(100),
})

export const NotificationGroupImageTargetSchema = z.object({ groupId: z.string().min(1) })

export const notificationGroupsCapability = {
  name: 'notification-groups',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /**
     * Post a message to a group: it reaches every member under that member's own policy. Refused
     * `not-found` for an unknown or disabled group, `not-allowed` for a caller who is not an
     * administrator, `rate-limited` over the per-group or per-sender burst, `bad-code` for a magic
     * code that names no group, `image-refused` when the message's `imageUrl` was not accepted (the
     * post is then not delivered and not recorded).
     */
    post: method(NotificationGroupPostInputSchema, GroupSendSummarySchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /** The external posts to groups, newest first, with every member's outcome. */
    history: method(
      NotificationGroupHistoryInputSchema,
      z.object({ posts: z.array(GroupPostSchema) }),
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'query',
        caller: 'required',
        systemCaller: true,
      },
    ),
    /** The group's magic code, shown again on demand (it lives in the keychain); `null` when none was issued. Administrator only. */
    revealMagicCode: method(
      NotificationGroupImageTargetSchema,
      z.object({ code: z.string().min(1).nullable() }),
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /** Issue a new magic code for the group; the previous one stops working at once. Administrator only. */
    rotateMagicCode: method(NotificationGroupImageTargetSchema, GroupMagicCodeResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      caller: 'required',
    }),
    /** Withdraw the group's magic code: external posts by code stop. Administrator only. */
    revokeMagicCode: method(
      NotificationGroupImageTargetSchema,
      z.object({ revoked: z.boolean() }),
      { role: 'baseline', auth: 'protected', kind: 'mutation', caller: 'required' },
    ),
    /** The look catalogue: ready names with a glyph and a colour a group can take in one click. */
    presets: method(z.object({}), z.object({ presets: z.array(GroupLookPresetSchema) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
    }),
    /**
     * A one-shot upload ticket (60 s) for the group's image: `PUT /addon/artifacts/a/<path>` with the
     * raw image, by the caller's own session, stores the staged original and answers its row. Then
     * `setImage` crops it. Administrator only; refused `not-found` for an unknown group.
     */
    requestImageUpload: method(NotificationGroupImageTargetSchema, GroupImageUploadResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      caller: 'required',
    }),
    /** Fetch the group's image from an https URL (a public address, 5 MB, an image) and stage it as the original. */
    importImageUrl: method(
      NotificationGroupImageTargetSchema.extend({ url: z.string().min(1).max(2048) }),
      GroupImageImportResultSchema,
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'mutation',
        caller: 'required',
        timeoutMs: 30_000,
      },
    ),
    /**
     * Make a staged or kept original of THIS group the group's image, cut by `crop`: the square the
     * phones draw is a new artifact, the original is kept for a later re-crop, and the artifacts of
     * the image it replaces are deleted.
     */
    setImage: method(
      NotificationGroupImageTargetSchema.extend({
        artifactId: ArtifactIdSchema,
        crop: GroupImageCropSchema,
      }),
      GroupImageSetResultSchema,
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'mutation',
        caller: 'required',
        timeoutMs: 30_000,
      },
    ),
    /** Cut the group's kept original again with a new crop; the original stays. Refused `no-image` when there is none. */
    setImageCrop: method(
      NotificationGroupImageTargetSchema.extend({ crop: GroupImageCropSchema }),
      GroupImageSetResultSchema,
      {
        role: 'baseline',
        auth: 'protected',
        kind: 'mutation',
        caller: 'required',
        timeoutMs: 30_000,
      },
    ),
    /** Remove the group's image (the original too); the group falls back to its glyph. */
    clearImage: method(NotificationGroupImageTargetSchema, GroupImageSetResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      caller: 'required',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition
export type INotificationGroupsProvider = InferProvider<typeof notificationGroupsCapability>
