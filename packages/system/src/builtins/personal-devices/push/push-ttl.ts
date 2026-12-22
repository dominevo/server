import { createHash } from 'node:crypto'
import {
  NOTIFICATION_META_EVENT_KIND,
  NOTIFICATION_META_RULE_ID,
  NotificationEventKindSchema,
} from '@dominevo/types'
import type { CanonicalNotification } from './push-payload.js'

/**
 * How long a push is worth delivering (planning#1242 R0). A phone that was off for an hour must
 * not wake to a flood of motion alerts that are an hour old: the push service drops a push past
 * its `apns-expiration`, and the phone's extension drops one that still arrives late.
 */
export type PushTtlKind = 'alarm' | 'device-event' | 'detection' | 'default'

/**
 * Seconds a push of each kind stays deliverable. One table, the only place it is decided:
 *  - `alarm` 30 min: an alarm is still something to act on well after the first minutes.
 *  - `device-event` 120 s: a doorbell press or a contact edge is over by then, answering it later
 *    helps nobody.
 *  - `detection` 5 min: motion, audio and occupancy; a catch-up inside a few minutes is useful,
 *    an old backlog is noise.
 *  - `default` 15 min: summaries, media, packages, system notices.
 * A call push has its own expiry (the ring's) and does not use this table.
 */
export const PUSH_TTL_SECONDS: Readonly<Record<PushTtlKind, number>> = {
  alarm: 1800,
  'device-event': 120,
  detection: 300,
  default: 900,
}

/** The sealed plaintext key that carries the expiry: UTC epoch seconds, the same value as `apns-expiration`. */
export const PUSH_EXPIRY_PLAIN_KEY = 'exp'

/** APNs refuses a collapse id over 64 bytes. */
export const MAX_COLLAPSE_ID_BYTES = 64

/**
 * What the relay accepts as a collapse id: 1-64 printable ASCII characters, no space. An id outside
 * it is refused with a bare 400, which switches collapsing off for that relay for an hour, so the id
 * is hashed instead (the same way an id over 64 bytes is).
 */
const RELAY_COLLAPSE_ID_PATTERN = new RegExp(`^[\\x21-\\x7e]{1,${MAX_COLLAPSE_ID_BYTES}}$`)

export function pushTtlKindOf(notification: CanonicalNotification): PushTtlKind {
  if (notification.category === 'alarm') return 'alarm'
  const parsed = NotificationEventKindSchema.safeParse(
    notification.metadata?.[NOTIFICATION_META_EVENT_KIND],
  )
  if (!parsed.success) return 'default'
  switch (parsed.data) {
    case 'device-event':
      return 'device-event'
    case 'detection':
    case 'audio':
    case 'occupancy':
      return 'detection'
    default:
      return 'default'
  }
}

/** Seconds this push stays relevant: the table's value for its kind (`ttl` on the wire). */
export function pushTtlSecondsOf(notification: CanonicalNotification): number {
  return PUSH_TTL_SECONDS[pushTtlKindOf(notification)]
}

/**
 * What the push is, for a phone that words or icons it before opening it (`kind` on the wire): the
 * event kind the rule carried (`detection`, `device-event`, `audio`...) when it set one, else the
 * notification's category, else nothing. Never a guess.
 */
export function pushKindOf(notification: CanonicalNotification): string | undefined {
  const parsed = NotificationEventKindSchema.safeParse(
    notification.metadata?.[NOTIFICATION_META_EVENT_KIND],
  )
  if (parsed.success) return parsed.data
  return notification.category
}

/** UTC epoch seconds after which this push is worth nothing. */
export function pushExpirationOf(notification: CanonicalNotification, nowMs: number): number {
  return Math.floor(nowMs / 1000) + PUSH_TTL_SECONDS[pushTtlKindOf(notification)]
}

/**
 * `apns-collapse-id`. The latest state wins for an alarm and a device event, so one rule on one
 * device is one banner (`<rule>:<device>`). A detection, audio or occupancy notification is an
 * EVENT: an update of the same event replaces it, two different events stay two banners
 * (`<rule>:<device>:<event or track id>`). Absent when the id needed is missing: nothing to
 * collapse by, never a guess.
 */
export function pushCollapseIdOf(notification: CanonicalNotification): string | undefined {
  const ruleId = scalarText(notification.metadata?.[NOTIFICATION_META_RULE_ID])
  if (ruleId === '' || notification.deviceId === undefined) return undefined
  const kind = pushTtlKindOf(notification)
  const base = `${ruleId}:${notification.deviceId}`
  let id = base
  if (kind === 'detection') {
    const subject = notification.eventId ?? scalarText(notification.metadata?.trackId)
    if (subject === '') return undefined
    id = `${base}:${subject}`
  } else if (kind === 'default') {
    return undefined
  }
  return RELAY_COLLAPSE_ID_PATTERN.test(id)
    ? id
    : `h:${createHash('sha256').update(id).digest('hex').slice(0, 32)}`
}

function scalarText(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}
