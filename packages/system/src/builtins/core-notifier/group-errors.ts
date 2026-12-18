import { type NotificationGroupErrorCode, userError } from '@dominevo/types'

/** Typed refusals of the groups cap; the code reaches the caller as `notification-group.<code>`. */
export function groupError(
  code: NotificationGroupErrorCode,
  retryAfterSec = 0,
  detail?: string,
): Error {
  switch (code) {
    case 'not-found':
      return userError('notification-group.not-found', undefined, 'Group not found')
    case 'not-allowed':
      return userError(
        'notification-group.not-allowed',
        undefined,
        'Only an administrator can post to or change a group',
      )
    case 'rate-limited':
      return userError(
        'notification-group.rate-limited',
        { retryAfter: retryAfterSec },
        `Too many messages to this group: try again in ${retryAfterSec} s`,
      )
    case 'bad-code':
      return userError('notification-group.bad-code', undefined, 'This magic code is not valid')
    case 'image-refused':
      return userError(
        'notification-group.image-refused',
        { reason: detail ?? 'unknown' },
        `The image was not accepted (${detail ?? 'unknown'}); nothing was posted`,
      )
  }
}
