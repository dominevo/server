/**
 * The notification groups of ONE person, as that person reads and writes them (planning#1600): the
 * four `*Own` methods of `notification-groups`. A write names a group by its id, a name and the few
 * settings a person may choose; who owns the group and that it is personal are decided by the hub,
 * so an input that carries them is refused, never ignored. Every text and every list has a bound:
 * these methods are open to everybody who can sign in.
 */
import { z } from 'zod'
import { AlarmStateSchema } from '../capabilities/alarm-panel.cap.js'
import { NotificationFieldSchema } from '../capabilities/notification-output.cap.js'
import { NcScheduleSchema, NcScheduleWindowSchema } from '../capabilities/notification-rules.cap.js'
import { HexColorSchema, NotificationGlyphSchema, POST_BODY_MAX, POST_TITLE_MAX } from './face.js'
import { GroupImageSchema, GroupMemberSchema } from './notifier-group.js'

/** The longest name of a person's own group. */
export const OWN_GROUP_NAME_MAX = 60
/** The most members of a person's own group. */
export const OWN_GROUP_MEMBERS_MAX = 50
const TARGET_ID_MAX = 200
const SCHEDULE_WINDOWS_MAX = 50
const TIMEZONE_MAX = 64
const DAYS_PER_WEEK = 7
/** A throttle window of a week. */
const THROTTLE_MAX_SEC = 7 * 24 * 3600

const TargetIdSchema = z.string().min(1).max(TARGET_ID_MAX)

const OwnGroupScheduleSchema = NcScheduleSchema.extend({
  windows: z
    .array(
      NcScheduleWindowSchema.extend({
        days: NcScheduleWindowSchema.shape.days.max(DAYS_PER_WEEK),
      }),
    )
    .min(1)
    .max(SCHEDULE_WINDOWS_MAX),
  timezone: z.string().max(TIMEZONE_MAX).optional(),
})

const OwnGroupMemberWhenSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('always') }),
  z.strictObject({ kind: z.literal('schedule'), schedule: OwnGroupScheduleSchema }),
  z.strictObject({
    kind: z.literal('alarm'),
    deviceId: z.number().int().nonnegative(),
    states: z.array(AlarmStateSchema).min(1).max(AlarmStateSchema.options.length),
  }),
])

/** A member row a person writes: the policy of `GroupMemberSchema`, bounded, no other key. */
export const OwnGroupMemberInputSchema = z.strictObject({
  targetId: TargetIdSchema,
  enabled: z.boolean().optional(),
  when: OwnGroupMemberWhenSchema.optional(),
  fields: z.array(NotificationFieldSchema).max(NotificationFieldSchema.options.length).optional(),
  templates: z
    .strictObject({
      title: z.string().max(POST_TITLE_MAX).optional(),
      body: z.string().max(POST_BODY_MAX).optional(),
    })
    .optional(),
  minPriority: z.number().int().min(1).max(5).optional(),
  throttleSec: z.number().int().nonnegative().max(THROTTLE_MAX_SEC).optional(),
  onlyIfUndelivered: z.array(TargetIdSchema).min(1).max(OWN_GROUP_MEMBERS_MAX).optional(),
})
export type OwnGroupMemberInput = z.infer<typeof OwnGroupMemberInputSchema>

const OwnGroupNameSchema = z.string().trim().min(1).max(OWN_GROUP_NAME_MAX)

/** What a person sets on their own group. Any other key is refused. */
export const OwnGroupSettingsSchema = z.strictObject({
  /** Absent keeps the stored one; `null` takes it off. */
  glyph: NotificationGlyphSchema.nullable().optional(),
  color: HexColorSchema.nullable().optional(),
  /** The whole list; absent keeps the stored one. */
  members: z.array(OwnGroupMemberInputSchema).max(OWN_GROUP_MEMBERS_MAX).optional(),
})
export type OwnGroupSettings = z.infer<typeof OwnGroupSettingsSchema>

export const CreateOwnGroupInputSchema = z.strictObject({
  name: OwnGroupNameSchema,
  settings: OwnGroupSettingsSchema,
})
export type CreateOwnGroupInput = z.infer<typeof CreateOwnGroupInputSchema>

export const UpdateOwnGroupInputSchema = z.strictObject({
  groupId: TargetIdSchema,
  name: OwnGroupNameSchema.optional(),
  settings: OwnGroupSettingsSchema,
})
export type UpdateOwnGroupInput = z.infer<typeof UpdateOwnGroupInputSchema>

export const OwnGroupRefSchema = z.strictObject({ groupId: TargetIdSchema })
export type OwnGroupRef = z.infer<typeof OwnGroupRefSchema>

/** One of the person's own groups, as `listOwn` answers it. */
export const OwnGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  glyph: NotificationGlyphSchema.nullable(),
  color: HexColorSchema.nullable(),
  image: GroupImageSchema.nullable(),
  members: z.array(GroupMemberSchema),
  /** Whether a phone with the app is a member; absent when it could not be read. */
  hasAppMember: z.boolean().optional(),
  /** Whether the group has a code for outside senders, never the code; absent when it could not be read. */
  hasMagicCode: z.boolean().optional(),
})
export type OwnGroup = z.infer<typeof OwnGroupSchema>
