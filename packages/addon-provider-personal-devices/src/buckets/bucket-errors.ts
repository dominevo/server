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
  }
}
