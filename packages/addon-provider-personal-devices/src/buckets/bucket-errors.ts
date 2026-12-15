import { type NOTIFICATION_BUCKET_ERROR_CODES, userError } from '@dominevo/types'

type BucketErrorCode = (typeof NOTIFICATION_BUCKET_ERROR_CODES)[number]

/** Typed refusals of the bucket cap; the code reaches the app as `notification-bucket.<code>`. */
export function bucketError(code: BucketErrorCode, retryAfterSec = 0): Error {
  switch (code) {
    case 'not-found':
      return userError('notification-bucket.not-found', undefined, 'Bucket not found')
    case 'not-allowed':
      return userError(
        'notification-bucket.not-allowed',
        undefined,
        'You cannot do this with this bucket',
      )
    case 'system-bucket':
      return userError(
        'notification-bucket.system-bucket',
        undefined,
        'A system bucket cannot be deleted or have its recipients changed',
      )
    case 'rate-limited':
      return userError(
        'notification-bucket.rate-limited',
        { retryAfter: retryAfterSec },
        `Too many messages to this bucket: try again in ${retryAfterSec} s`,
      )
    case 'everyone-admin-only':
      return userError(
        'notification-bucket.everyone-admin-only',
        undefined,
        'Only an administrator can share a bucket with every user',
      )
    case 'grants-owner-only':
      return userError(
        'notification-bucket.grants-owner-only',
        undefined,
        'Only the owner of a bucket or an administrator can change who it is shared with',
      )
    case 'unknown-user':
      return userError(
        'notification-bucket.unknown-user',
        undefined,
        'A grant names a user who does not exist',
      )
    case 'name-reserved':
      return userError(
        'notification-bucket.name-reserved',
        undefined,
        'This name is reserved for a system bucket',
      )
    case 'too-many-buckets':
      return userError(
        'notification-bucket.too-many-buckets',
        undefined,
        'You already own the most buckets one person can have',
      )
    case 'images-unavailable':
      return userError(
        'notification-bucket.images-unavailable',
        undefined,
        'Bucket images are not available on this hub',
      )
    case 'invalid-mute':
      return userError(
        'notification-bucket.invalid-mute',
        undefined,
        'A mute must end in the future, within a year',
      )
  }
}
