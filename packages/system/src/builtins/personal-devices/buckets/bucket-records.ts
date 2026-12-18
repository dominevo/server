import { z } from 'zod'
import {
  BucketPostSchema,
  BucketUserStateSchema,
  NotificationBucketSchema,
  defineRecordKinds,
} from '@dominevo/types'

/** `notification-buckets`: one row per bucket, system ones included; the row id is the bucket id. */
export const BucketRowSchema = NotificationBucketSchema
export type BucketRow = z.infer<typeof BucketRowSchema>

/** `notification-bucket-user-state`: one row per (bucket, user) who changed a setting; the id is `<bucketId>:<userId>`. */
export const BucketStateRowSchema = BucketUserStateSchema
export type BucketStateRow = z.infer<typeof BucketStateRowSchema>

/** How long an external post stays readable in the notification history. */
export const BUCKET_POST_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

export const personalDeviceBucketRecordKinds = defineRecordKinds({
  'notification-buckets': {
    schema: BucketRowSchema,
    class: 'config',
    writeTrigger:
      'a person creates, edits or deletes a bucket they manage; the three system buckets are seeded once at start and never overwritten',
    device: 'none',
    at: 'none',
    retention: {
      none: 'a bucket is kept until its manager deletes it; a system bucket is never deleted',
    },
    deviceRemoval: 'none',
  },
  'notification-bucket-user-state': {
    schema: BucketStateRowSchema,
    class: 'config',
    writeTrigger:
      'a person mutes a bucket (forever or until an instant) or gives it their own name; an elapsed mute is read as expired, never rewritten',
    device: 'none',
    at: 'none',
    retention: {
      none: 'one row per (bucket, user); it goes with its bucket and is never aged out',
    },
    deviceRemoval: 'none',
  },
  'notification-bucket-posts': {
    schema: BucketPostSchema,
    class: 'audit',
    writeTrigger:
      'a message is posted to a bucket from outside (notification-buckets.sendMessage): one row per post with every recipient outcome',
    device: 'none',
    at: 'required',
    retention: { ttlMs: BUCKET_POST_RETENTION_MS, from: 'at' },
  },
})
