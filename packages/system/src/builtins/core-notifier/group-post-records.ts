import type { z } from 'zod'
import { GroupPostSchema, defineRecordKinds, type DefinedRecordKind } from '@dominevo/types'

/** How long an external post stays readable in the notification history. */
export const GROUP_POST_RETENTION_MS: number = 30 * 24 * 60 * 60 * 1000

const _groupPostRecordKinds = defineRecordKinds({
  'notification-group-posts': {
    schema: GroupPostSchema,
    class: 'audit',
    writeTrigger:
      'a message is posted to a notifier group from outside (notification-groups.post): one row per post with every member outcome',
    device: 'none',
    at: 'required',
    // A group's own history (an owner reads only theirs): the newest first, never scanning other groups' rows.
    indexes: [{ name: 'by_group', fields: ['groupId', 'createdAt'] }],
    retention: { ttlMs: GROUP_POST_RETENTION_MS, from: 'at' },
  },
})

export type GroupPostRecordKindsMap = {
  readonly 'notification-group-posts': DefinedRecordKind<z.ZodType<z.infer<typeof GroupPostSchema>>>
}

export const groupPostRecordKinds: GroupPostRecordKindsMap = _groupPostRecordKinds
