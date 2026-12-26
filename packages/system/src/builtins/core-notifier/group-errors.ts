import { GROUP_LIMIT_PER_OWNER, type NotificationGroupErrorCode, userError } from '@dominevo/types'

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
        'Only an administrator or the owner of the group can post to or change it',
      )
    case 'rate-limited':
      return userError(
        'notification-group.rate-limited',
        { retryAfter: retryAfterSec },
        `Too many messages to this group: try again in ${retryAfterSec} s`,
      )
    case 'bad-code':
      return userError('notification-group.bad-code', undefined, 'This magic code is not valid')
    case 'member-not-owned':
      return userError(
        'notification-group.member-not-owned',
        { targetId: detail ?? 'unknown' },
        `${detail ?? 'A member'} is not one of your own notifiers: a personal group can only hold your own`,
      )
    case 'member-unverifiable':
      return userError(
        'notification-group.member-unverifiable',
        undefined,
        'A notifier could not be checked right now: nothing was saved, try again',
      )
    case 'limit-reached':
      return userError(
        'notification-group.limit-reached',
        { max: GROUP_LIMIT_PER_OWNER },
        `You already have ${GROUP_LIMIT_PER_OWNER} groups, the most one person can have`,
      )
    case 'blocks-refused':
      return userError(
        'notification-group.blocks-refused',
        { reason: detail ?? 'unknown' },
        `The blocks were not accepted (${detail ?? 'unknown'}); nothing was posted`,
      )
    case 'setting-refused':
      return userError(
        'notification-group.setting-refused',
        { setting: detail ?? 'unknown' },
        `${detail ?? 'A setting'} cannot be set on a group of your own, or is over its limit: nothing was saved`,
      )
    case 'image-refused':
      return userError(
        'notification-group.image-refused',
        { reason: detail ?? 'unknown' },
        `The image was not accepted (${detail ?? 'unknown'}); nothing was posted`,
      )
  }
}
