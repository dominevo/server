import { z } from 'zod'
import {
  GroupImageImportResultSchema,
  GroupImageSetResultSchema,
  GroupImageUploadResultSchema,
  GroupMagicCodeResultSchema,
  GroupMessageSchema,
  GroupLookPresetSchema,
  GroupPostSchema,
  GroupSendSummarySchema,
} from '../notification/group-posts.js'
import { ArtifactIdSchema } from '../artifacts/artifact.js'
import { GroupImageCropSchema } from '../notification/notifier-group.js'
import {
  CreateOwnGroupInputSchema,
  OwnGroupRefSchema,
  OwnGroupSchema,
  UpdateOwnGroupInputSchema,
} from '../notification/own-groups.js'
import {
  CreateOwnNotifierInputSchema,
  OwnNotifierRefSchema,
  OwnNotifierSchema,
  OwnNotifierTestResultSchema,
  UpdateOwnNotifierInputSchema,
} from '../notification/own-notifiers.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `notification-groups` — what an outside sender does with a notifier group (planning#1259 S2.3b):
 * post to it, read what was posted, and pick a look. The group itself is a `notification-output`
 * target of the core notifier; this cap is its external-post surface and the editor of its look
 * image (S2.3c: the image is an artifact, never base64 on a method, D613). A group belongs to its owner
 * (a person's own personal group, or an administrator's): every call below is for an
 * administrator or the group's owner (S2.6), one gate, and a person's history is their own
 * groups'. A token posts as the user it was minted for, so it reaches only that user's groups
 * unless it holds the whole scope.
 */

/**
 * Exactly one of `groupId` and `magicCode` names the group. A `magicCode` is honoured only for the
 * hub's own public route (the provider refuses it from anyone else). How a post arrived
 * (`via`) is derived from the caller, never taken from the input.
 */
export const NotificationGroupPostInputSchema = z
  .object({
    groupId: z.string().min(1).optional(),
    magicCode: z.string().min(1).max(256).optional(),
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
     * `not-found` for an unknown or disabled group, `not-allowed` for a caller who is neither an
     * administrator nor the group's owner, `rate-limited` over the per-group or per-sender burst, `bad-code` for a magic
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
    /** The group's magic code, shown again on demand (it lives in the keychain); `null` when none was issued. Administrator or the group's owner. */
    revealMagicCode: method(
      NotificationGroupImageTargetSchema,
      z.object({ code: z.string().min(1).nullable() }),
      { role: 'baseline', auth: 'protected', kind: 'query', caller: 'required' },
    ),
    /** Issue a new magic code for the group; the previous one stops working at once. Administrator or the group's owner. */
    rotateMagicCode: method(NotificationGroupImageTargetSchema, GroupMagicCodeResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      caller: 'required',
    }),
    /** Withdraw the group's magic code: external posts by code stop. Administrator or the group's owner. */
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
    /**
     * The caller's OWN personal groups, with their members and look.
     *
     * planning#1600: the four `*Own` methods are for a PERSON who
     * signed in, administrator or not: a token, a device credential and a share link are refused,
     * and so is a call that carries nobody. The person is the call's own, never a field of the input.
     */
    listOwn: method(z.object({}), z.object({ groups: z.array(OwnGroupSchema) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /**
     * Create a personal group of the caller. Refused `setting-refused` when the input carries
     * anything but a name, a glyph, a colour and members, `member-not-owned` for a member that is
     * not the caller's own notifier, `limit-reached` at the most groups one person may have.
     */
    createOwn: method(CreateOwnGroupInputSchema, z.object({ id: z.string().min(1) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /**
     * Change a personal group of the caller: its name, glyph, colour and members, never its owner,
     * scope or kind. `not-allowed` for a group that is not theirs and for one that does not exist.
     */
    updateOwn: method(UpdateOwnGroupInputSchema, z.object({ ok: z.literal(true) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      caller: 'required',
    }),
    /** Delete a personal group of the caller, its image and its code with it. Refused like `updateOwn`. */
    deleteOwn: method(OwnGroupRefSchema, z.object({ ok: z.literal(true) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'delete',
      caller: 'required',
    }),
    /**
     * The caller's OWN notifiers, their secrets shown as set or not set.
     *
     * planning#1600: the instances of the `notifiers` addon are read and written by
     * administrators only, so a person reaches theirs here, admitted exactly like `listOwn`.
     */
    listOwnNotifiers: method(z.object({}), z.object({ notifiers: z.array(OwnNotifierSchema) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
      caller: 'required',
    }),
    /**
     * Create a notifier of the caller. Refused `setting-refused` for a value the form of its kind
     * does not have, `limit-reached` at the most notifiers one person may have.
     */
    createOwnNotifier: method(CreateOwnNotifierInputSchema, z.object({ id: z.string().min(1) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'create',
      caller: 'required',
    }),
    /**
     * Change a notifier of the caller: its name, its values and its switch, never its owner or
     * kind. `not-allowed` for one that is not theirs and for one that does not exist.
     */
    updateOwnNotifier: method(UpdateOwnNotifierInputSchema, z.object({ ok: z.literal(true) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      caller: 'required',
    }),
    /** Delete a notifier of the caller. Refused like `updateOwnNotifier`, and while something uses it. */
    deleteOwnNotifier: method(OwnNotifierRefSchema, z.object({ ok: z.literal(true) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      access: 'delete',
      caller: 'required',
    }),
    /** Send the test message of a STORED notifier of the caller; the input carries no values to try. */
    testOwnNotifier: method(OwnNotifierRefSchema, OwnNotifierTestResultSchema, {
      role: 'baseline',
      auth: 'protected',
      kind: 'mutation',
      caller: 'required',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition
export type INotificationGroupsProvider = InferProvider<typeof notificationGroupsCapability>
