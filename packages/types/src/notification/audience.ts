import {
  type BucketPerson,
  type NotificationBucket,
  SYSTEM_BUCKET_IDS,
  bucketIdOfTarget,
  bucketReaches,
} from './buckets.js'
import { type NotificationCategory, categoryOfSystemBucket, categoryOrSystem } from './category.js'

/**
 * WHO a notification goes to, as a built-in recipient list (planning#1042). The three audiences
 * are derived targets of the `dominevo-bucket` kind: nothing is stored, and a personal group stays
 * a stored `NotificationBucket`. "Only me" is not one of them: it is the owner's own
 * `dominevo-app` phones.
 *
 * - `default` ("Dominevo"): everyone, except a `system`-category notification, which is for admins.
 * - `admins`: administrators.
 * - `device` ("whoever sees the device"): everyone, narrowed to who may see the notification's
 *   camera. With no camera there is nobody to narrow to, so it reaches administrators.
 */
export const NOTIFICATION_AUDIENCES = ['default', 'admins', 'device'] as const
export type NotificationAudience = (typeof NOTIFICATION_AUDIENCES)[number]

/** What a picker calls each audience. */
export const NOTIFICATION_AUDIENCE_LABELS: Readonly<Record<NotificationAudience, string>> = {
  default: 'Dominevo',
  admins: 'Admins only',
  device: 'Whoever sees the device',
}

const AUDIENCE_TARGET_PREFIX = 'dominevo-audience-'

export function audienceTargetId(audience: NotificationAudience): string {
  return `${AUDIENCE_TARGET_PREFIX}${audience}`
}

/** The audience a target id names, or null when it is not one. */
export function audienceOfTarget(targetId: string): NotificationAudience | null {
  if (!targetId.startsWith(AUDIENCE_TARGET_PREFIX)) return null
  const name = targetId.slice(AUDIENCE_TARGET_PREFIX.length)
  return NOTIFICATION_AUDIENCES.find((audience) => audience === name) ?? null
}

export interface AudienceTarget {
  readonly audience: NotificationAudience
}

/** What a send is addressed to: an audience, or a stored group (a legacy system row included). */
export type RecipientTarget = NotificationBucket | AudienceTarget

export function isAudienceTarget(target: RecipientTarget): target is AudienceTarget {
  return 'audience' in target
}

/** The two facts of a notification that decide who is reached. */
export interface AudienceNotification {
  readonly category?: NotificationCategory | undefined
  readonly deviceId?: number | undefined
}

/** A system bucket as it was before categories: the audience and category its rules and posts now mean. */
export interface LegacySystemRoute {
  readonly audience: NotificationAudience
  readonly category: NotificationCategory
}

/** `sendMessage` to a system bucket, and a rule target left on one, route here; null for any other id. */
export function legacySystemBucketRoute(bucketId: string): LegacySystemRoute | null {
  const category = categoryOfSystemBucket(bucketId)
  if (category === null) return null
  return {
    audience: bucketId === SYSTEM_BUCKET_IDS.admin ? 'admins' : 'default',
    category,
  }
}

/** The audience target a rule's `dominevo-bucket-<system id>` becomes, or null for any other target. */
export function legacyAudienceTargetId(targetId: string): string | null {
  const bucketId = bucketIdOfTarget(targetId)
  if (bucketId === null) return null
  const route = legacySystemBucketRoute(bucketId)
  return route === null ? null : audienceTargetId(route.audience)
}

/**
 * The category a delivery is made under: the notification's own, else the one of a legacy system
 * bucket it was addressed to, else `system`. It names the sender on the phone and the mute key.
 */
export function categoryForTarget(
  target: RecipientTarget,
  notification: AudienceNotification,
): NotificationCategory {
  if (notification.category !== undefined) return notification.category
  if (!isAudienceTarget(target) && target.system) {
    return legacySystemBucketRoute(target.id)?.category ?? categoryOrSystem(undefined)
  }
  return categoryOrSystem(undefined)
}

/** A `device` audience asked about a notification with no camera: it falls back to administrators. */
export function audienceDeviceFallback(
  target: RecipientTarget,
  notification: AudienceNotification,
): boolean {
  return (
    isAudienceTarget(target) && target.audience === 'device' && notification.deviceId === undefined
  )
}

function audienceReaches(
  audience: NotificationAudience,
  notification: AudienceNotification,
  person: BucketPerson,
): boolean {
  switch (audience) {
    case 'admins':
      return person.isAdmin
    case 'default':
      return categoryOrSystem(notification.category) === 'system' ? person.isAdmin : true
    case 'device':
      return notification.deviceId === undefined ? person.isAdmin : true
  }
}

/**
 * Whether one person is in the audience of a send, BEFORE the camera narrowing and the account
 * checks the fan-out applies. The one place that reads a target: a personal group is its members.
 */
export function resolveAudience(
  target: RecipientTarget,
  notification: AudienceNotification,
  person: BucketPerson,
): boolean {
  if (isAudienceTarget(target)) return audienceReaches(target.audience, notification, person)
  if (target.system) {
    const route = legacySystemBucketRoute(target.id)
    if (route !== null) {
      return audienceReaches(
        route.audience,
        { ...notification, category: categoryForTarget(target, notification) },
        person,
      )
    }
  }
  return bucketReaches(target, person)
}
