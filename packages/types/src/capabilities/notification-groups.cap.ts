import { z } from 'zod'
import {
  GroupMessageSchema,
  GroupLookPresetSchema,
  GroupPostSchema,
  GroupSendSummarySchema,
} from '../notification/group-posts.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'
import { method, type CapabilityDefinition, type InferProvider } from './capability-definition.js'

/**
 * `notification-groups` — what an outside sender does with a notifier group (planning#1259 S2.3b):
 * post to it, read what was posted, and pick a look. The group itself is a `notification-output`
 * target of the core notifier; this cap is its external-post surface. Groups are administrator
 * owned, so posting and reading history are administrator calls (a token minted for an
 * administrator, or an in-process caller).
 */

export const NotificationGroupPostInputSchema = z.object({
  groupId: z.string().min(1),
  message: GroupMessageSchema,
})
export type NotificationGroupPostInput = z.infer<typeof NotificationGroupPostInputSchema>

export const NotificationGroupHistoryInputSchema = z.object({
  /** Only this group's posts; absent = every group's. */
  groupId: z.string().min(1).optional(),
  since: z.number().optional(),
  until: z.number().optional(),
  limit: z.number().int().min(1).max(200).default(100),
})

export const notificationGroupsCapability = {
  name: 'notification-groups',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /**
     * Post a message to a group: it reaches every member under that member's own policy. Refused
     * `not-found` for an unknown or disabled group, `not-allowed` for a caller who is not an
     * administrator, `rate-limited` over the per-group or per-sender burst.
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
    /** The look catalogue: ready names with a glyph and a colour a group can take in one click. */
    presets: method(z.object({}), z.object({ presets: z.array(GroupLookPresetSchema) }), {
      role: 'baseline',
      auth: 'protected',
      kind: 'query',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition
export type INotificationGroupsProvider = InferProvider<typeof notificationGroupsCapability>
