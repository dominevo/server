import { z } from 'zod'
import { BucketUserStateSchema, NotificationBucketSchema, defineRecordKinds } from '@dominevo/types'

/** `notification-buckets`: one row per bucket, system ones included; the row id is the bucket id. */
export const BucketRowSchema = NotificationBucketSchema
export type BucketRow = z.infer<typeof BucketRowSchema>

/** `notification-bucket-user-state`: one row per (bucket, user) who changed a setting; the id is `<bucketId>:<userId>`. */
export const BucketStateRowSchema = BucketUserStateSchema
export type BucketStateRow = z.infer<typeof BucketStateRowSchema>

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
    writeTrigger: 'a person mutes a bucket or gives it their own name',
    device: 'none',
    at: 'none',
    retention: {
      none: 'one row per (bucket, user); it goes with its bucket and is never aged out',
    },
    deviceRemoval: 'none',
  },
})
