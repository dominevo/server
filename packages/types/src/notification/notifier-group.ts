/**
 * A notifier group: a notification target whose delivery is a fan-out to other targets (D1071).
 *
 * The group is an instance of `notification-output` of the record kind `notify-group`, owned by the
 * core builtin `core-notifier`. Its body holds a `members` list; each member is a target id plus the
 * policy that decides whether, and with what content, that member receives a notification.
 *
 * Everything here is pure: the schemas, the per-member decision, the content shaping and the clamp to a
 * member's own capabilities. Delivery, the throttle and the retry ledger live in the builtin.
 */
import { z } from 'zod'
import { ArtifactIdSchema } from '../artifacts/artifact.js'
import { AlarmStateSchema } from '../capabilities/alarm-panel.cap.js'
import {
  type GroupMemberOutcome,
  type GroupSkipReason,
  type NotificationFace,
  type NotificationField,
  NotificationFieldSchema,
  type TargetKindCaps,
} from '../capabilities/notification-output.cap.js'
import { NcScheduleSchema } from '../capabilities/notification-rules.cap.js'
import type { Notification } from '../interfaces/notification.js'
import { writeNotificationBlocks } from '../schemas/notification-blocks-text.js'
import type { TimeSite } from '../time/time-spec.js'
import {
  FACE_DEFAULT_COLOR,
  HexColorSchema,
  NotificationGlyphSchema,
  type FaceImage,
} from './face.js'
import { isScheduleActive } from './schedule.js'

/** The target kind a group is. */
export const NOTIFIER_GROUP_KIND = 'group'

/** The target kind of the Dominevo app on a registered phone (the personal-devices addon's one kind). */
export const DOMINEVO_APP_TARGET_KIND = 'dominevo-app'

const APP_TARGET_ID_PREFIX = `${DOMINEVO_APP_TARGET_KIND}-`

/** The target id of a phone: derived from its device id, never stored. */
export function appTargetId(deviceId: number): string {
  return `${APP_TARGET_ID_PREFIX}${deviceId}`
}

/** The device id a target id names, or null when it is not a phone's app target. */
export function deviceIdOfAppTarget(targetId: string): number | null {
  if (!targetId.startsWith(APP_TARGET_ID_PREFIX)) return null
  const digits = targetId.slice(APP_TARGET_ID_PREFIX.length)
  if (!/^[0-9]+$/.test(digits)) return null
  const deviceId = Number(digits)
  return Number.isSafeInteger(deviceId) ? deviceId : null
}

/** The core builtin that owns groups. */
export const NOTIFIER_GROUP_ADDON_ID = 'core-notifier'

/** When a member receives: always, inside a schedule, or while an alarm panel is in a state. */
export const GroupMemberWhenSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('always') }),
  z.object({ kind: z.literal('schedule'), schedule: NcScheduleSchema }),
  z.object({
    kind: z.literal('alarm'),
    deviceId: z.number().int().nonnegative(),
    states: z.array(AlarmStateSchema).min(1),
  }),
])
export type GroupMemberWhen = z.infer<typeof GroupMemberWhenSchema>

/** The `metadata` key a sender stamps with the kind of event behind a notification. */
export const NOTIFICATION_META_EVENT_KIND = 'eventKind'

/** The `metadata` key a sender stamps with the detected class (person, car, ...) of a notification. */
export const NOTIFICATION_META_CLASS_NAME = 'className'

/** The `metadata` key a sender stamps with the rule that produced a notification. */
export const NOTIFICATION_META_RULE_ID = 'ruleId'

/** The `metadata` key a notifier group stamps with its own id on what each member receives: the scope a recipient mutes. */
export const NOTIFICATION_META_GROUP_ID = 'groupId'

/**
 * The `metadata` key a sender stamps with the identity of ONE delivery (the outbox row). A retry of
 * that row carries the same id; a different row never does. A group keys its delivered-set on it.
 */
export const NOTIFICATION_META_DELIVERY_ID = 'deliveryId'

/**
 * The `metadata` key of an outbox retry of a group send: the ids of the members whose push
 * certainly never left. Only those are sent again; every other member counts as already handled,
 * whatever the group remembers (the memory is lost at a restart, the row is not). A first pass
 * carries it too when the subject may only be shown to some people (planning#1589): the members
 * left out are the ones it must not reach.
 */
export const NOTIFICATION_META_RETRY_MEMBERS = 'retryMembers'

/**
 * The `metadata` key naming the members of a group whose person may not see the subject. They are
 * left out of {@link NOTIFICATION_META_RETRY_MEMBERS} too, which alone keeps them unsent: this one
 * only gives the skip its own reason.
 */
export const NOTIFICATION_META_BARRED_MEMBERS = 'barredMembers'

/**
 * The `metadata` key naming the members whose person stopped what the message is about for
 * themselves (planning#1504): each is skipped as `stopped`, and only if it would have been sent.
 */
export const NOTIFICATION_META_STOPPED_MEMBERS = 'stoppedMembers'

function idsUnder(
  metadata: Readonly<Record<string, unknown>> | undefined,
  key: string,
): ReadonlySet<string> | undefined {
  const named = metadata?.[key]
  if (!Array.isArray(named)) return undefined
  const ids: readonly unknown[] = named
  return new Set(ids.filter((id): id is string => typeof id === 'string'))
}

/** The members whose person may not see the subject; empty when the send names none. */
export function barredMembersOf(
  metadata: Readonly<Record<string, unknown>> | undefined,
): ReadonlySet<string> {
  return idsUnder(metadata, NOTIFICATION_META_BARRED_MEMBERS) ?? new Set()
}

/** The members left out for their person's own stop; empty when the send names none. */
export function stoppedMembersOf(
  metadata: Readonly<Record<string, unknown>> | undefined,
): ReadonlySet<string> {
  return idsUnder(metadata, NOTIFICATION_META_STOPPED_MEMBERS) ?? new Set()
}

/** The members a retry names, or `undefined` for a first pass. */
export function retryMembersOf(
  metadata: Readonly<Record<string, unknown>> | undefined,
): ReadonlySet<string> | undefined {
  return idsUnder(metadata, NOTIFICATION_META_RETRY_MEMBERS)
}

/** What kind of event a notification is about. */
export const NotificationEventKindSchema = z.enum([
  'detection',
  'audio',
  'device-event',
  'occupancy',
  'package',
  'appliance',
  'system-event',
  'timelapse',
  'summary',
  'calendar',
])
export type NotificationEventKind = z.infer<typeof NotificationEventKindSchema>

/**
 * One member's policy. Every key but `targetId` is optional and means "no restriction" when absent
 * (never a Zod default: a default does not run on the addon cap path).
 */
export const GroupMemberSchema = z.object({
  targetId: z.string().min(1),
  enabled: z.boolean().optional(),
  when: GroupMemberWhenSchema.optional(),
  /** Which message fields this member receives. Absent = all of them. */
  fields: z.array(NotificationFieldSchema).optional(),
  /** `{{title}}`, `{{body}}`, `{{priority}}` and any `{{key}}` of the notification's metadata. */
  templates: z.object({ title: z.string().optional(), body: z.string().optional() }).optional(),
  minPriority: z.number().int().min(1).max(5).optional(),
  /** At most one delivery per window; a burst becomes one. 0 or absent = no throttle. */
  throttleSec: z.number().int().nonnegative().optional(),
  /**
   * Escalation: the target ids of other members of this group. This member is tried only when
   * NONE of them was delivered in the same send (each failed or was skipped). Absent = always tried.
   */
  onlyIfUndelivered: z.array(z.string().min(1)).min(1).optional(),
})
export type GroupMember = z.infer<typeof GroupMemberSchema>

/**
 * The LOOK of a group (planning#1259): an icon from the notification glyph list and a `#RRGGBB` colour,
 * both optional, stored in the group's config beside `members`. The name is the group's own.
 */
/** The square a crop cuts from the original: top-left corner and side as fractions (the artifact transform's own). */
export const GroupImageCropSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  size: z.number().gt(0).max(1),
})
export type GroupImageCrop = z.infer<typeof GroupImageCropSchema>

/**
 * A group's look image on the artifact store (planning#1259 S2.3c): `artifactId` is the derived
 * square the phones draw, `original` the uploaded body it was cut from and the crop that cut it, so
 * a re-crop starts from the original and never from a derived copy.
 */
export const GroupImageSchema = z.object({
  artifactId: ArtifactIdSchema,
  original: z.object({ artifactId: ArtifactIdSchema, crop: GroupImageCropSchema }),
})
export type GroupImage = z.infer<typeof GroupImageSchema>

export const GroupLookSchema = z.object({
  glyph: NotificationGlyphSchema.optional(),
  color: HexColorSchema.optional(),
  /** An image drawn in place of the glyph: the artifact shape every write produces. */
  image: GroupImageSchema.optional(),
})
export type GroupLook = z.infer<typeof GroupLookSchema>

/**
 * The sender face a group's push wears: its id (the phone files the push under it), its name, its
 * glyph or image and its colour. A group that chose NEITHER a valid glyph nor a valid image has no
 * look (a colour alone is not one): it returns `undefined`, the push carries no face, and the phone
 * shows the app icon and the plain title. The default colour only fills in when a glyph or an image
 * exists. An unreadable look field is left out, never guessed.
 */
export function groupFaceOf(group: {
  readonly id: string
  readonly name: string
  readonly config: Readonly<Record<string, unknown>>
}): NotificationFace | undefined {
  const glyph = NotificationGlyphSchema.safeParse(group.config['glyph'])
  const color = HexColorSchema.safeParse(group.config['color'])
  const stored = GroupImageSchema.safeParse(group.config['image'])
  const image: FaceImage | undefined = stored.success
    ? { artifactId: stored.data.artifactId }
    : undefined
  if (!glyph.success && image === undefined) return undefined
  return {
    id: group.id,
    name: group.name,
    ...(glyph.success ? { glyph: glyph.data } : {}),
    ...(image === undefined ? {} : { image }),
    color: color.success ? color.data : FACE_DEFAULT_COLOR,
  }
}

/** The members a group's config holds, and how many rows could not be read. */
export interface GroupMembersRead {
  readonly members: readonly GroupMember[]
  readonly invalid: number
}

/** Read the `members` of a group's config; an unreadable row is counted, never silently dropped. */
export function groupMembersOf(config: Readonly<Record<string, unknown>>): GroupMembersRead {
  const rows = config['members']
  if (!Array.isArray(rows)) return { members: [], invalid: 0 }
  const members: GroupMember[] = []
  let invalid = 0
  for (const row of rows) {
    const parsed = GroupMemberSchema.safeParse(row)
    if (parsed.success) members.push(parsed.data)
    else invalid += 1
  }
  return { members, invalid }
}

export type MemberDecision =
  | { readonly send: true }
  | { readonly send: false; readonly reason: GroupSkipReason }

export interface MemberDecisionInput {
  readonly member: GroupMember
  readonly notification: Notification
  readonly nowMs: number
  /** The alarm state read for an `alarm` member; `null` = the read failed. */
  readonly alarmState?: z.infer<typeof AlarmStateSchema> | null
  /** A site carrying the season and holiday, for a `schedule` member whose schedule names a mode. */
  readonly site?: TimeSite
}

/**
 * Whether a fallback member is needed: none of the members it backs up was delivered. A member
 * skipped as `already-delivered` got this notification on an earlier attempt, so it counts as
 * delivered; one with no outcome yet (listed later, or not in the group) counts as not delivered.
 * One skipped as `stopped` is neither: its person asked for that silence, so the others decide, and
 * a fallback of stopped members only is not needed.
 */
export function escalationNeeded(
  member: GroupMember,
  outcomes: readonly GroupMemberOutcome[],
): boolean {
  if (member.onlyIfUndelivered === undefined) return true
  const delivered = new Set(
    outcomes
      .filter(
        (outcome) =>
          outcome.status === 'sent' ||
          // A member still running at its bound has not failed: a fallback now would double it.
          outcome.status === 'pending' ||
          (outcome.status === 'skipped' && outcome.reason === 'already-delivered'),
      )
      .map((outcome) => outcome.targetId),
  )
  const stopped = new Set(
    outcomes
      .filter((outcome) => outcome.status === 'skipped' && outcome.reason === 'stopped')
      .map((outcome) => outcome.targetId),
  )
  const primaries = member.onlyIfUndelivered.filter((targetId) => !stopped.has(targetId))
  if (primaries.length === 0 && member.onlyIfUndelivered.length > 0) return false
  return !primaries.some((targetId) => delivered.has(targetId))
}

/** The policy of one member that needs no state of the group: enabled, priority, schedule, alarm. */
export function decideMember(input: MemberDecisionInput): MemberDecision {
  const { member, notification, nowMs } = input
  if (member.enabled === false) return { send: false, reason: 'member-disabled' }
  if (member.minPriority !== undefined && notification.priority < member.minPriority) {
    return { send: false, reason: 'below-min-priority' }
  }
  const when = member.when
  if (when?.kind === 'schedule' && !isScheduleActive(when.schedule, nowMs, input.site)) {
    return { send: false, reason: 'schedule-inactive' }
  }
  if (when?.kind === 'alarm') {
    if (input.alarmState === undefined || input.alarmState === null) {
      return { send: false, reason: 'alarm-unreadable' }
    }
    if (!when.states.includes(input.alarmState)) return { send: false, reason: 'alarm-state' }
  }
  return { send: true }
}

/** `{{name}}` filled from the notification; an unknown name is empty. */
export function renderMemberTemplate(template: string, notification: Notification): string {
  return template.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_match, name: string) => {
    if (name === 'title') return notification.title ?? ''
    if (name === 'body') return notification.body
    if (name === 'priority') return String(notification.priority)
    const value = notification.metadata?.[name]
    return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  })
}

/** The closed text for this member: gone with a body of its own, without a title of its own. */
function closedForMember(
  member: GroupMember,
  closed: Notification['closed'],
  title: boolean,
  body: boolean,
): Notification['closed'] {
  if (closed === undefined || !body || member.templates?.body !== undefined) return undefined
  return title && member.templates?.title === undefined ? closed : { body: closed.body }
}

/** The notification as this member should receive it: its templates applied, its fields kept. */
export function shapeForMember(member: GroupMember, notification: Notification): Notification {
  const keep = (field: NotificationField): boolean =>
    member.fields === undefined || member.fields.includes(field)
  const title =
    member.templates?.title !== undefined
      ? renderMemberTemplate(member.templates.title, notification)
      : notification.title
  const body =
    member.templates?.body !== undefined
      ? renderMemberTemplate(member.templates.body, notification)
      : notification.body
  const { attachments, actions, sound, clickUrl, closed, blocks, ...rest } = notification
  const closedOwn = closedForMember(member, closed, keep('title'), keep('body'))
  return {
    ...rest,
    ...(closedOwn === undefined ? {} : { closed: closedOwn }),
    body: keep('body') ? body : '',
    // A body the member's own template wrote is a written one.
    ...(keep('body') && blocks !== undefined
      ? { blocks: member.templates?.body === undefined ? blocks : { ...blocks, body: 'own' } }
      : {}),
    ...(keep('title') && title !== undefined ? { title } : { title: undefined }),
    priority: keep('priority') ? notification.priority : 3,
    ...(keep('attachments') && attachments !== undefined ? { attachments } : {}),
    ...(keep('actions') && actions !== undefined ? { actions } : {}),
    ...(keep('sound') && sound !== undefined ? { sound } : {}),
    ...(keep('clickUrl') && clickUrl !== undefined ? { clickUrl } : {}),
  }
}

/**
 * The notification as ONE member's own kind can take it: its text fields, body length, attachment
 * media types and count, action count, level, sound and click URL. The group's own caps are permissive and only keep the
 * notification center from stripping a field before the group sees it; a member gets its own limits.
 */
export function clampToCaps(notification: Notification, caps: TargetKindCaps): Notification {
  const { attachments, actions, sound, clickUrl, level, blocks, ...rest } = notification
  const bodyDelivered = caps.text?.body !== false
  // Blocks nobody wrote a body for are cut at a whole row; a member's notifier says them again its own way.
  const body =
    blocks?.body === 'said'
      ? writeNotificationBlocks(blocks.blocks, {
          max: caps.bodyMaxLen,
          left: blocks.left,
          more: blocks.more,
        }).text
      : notification.body.slice(0, caps.bodyMaxLen)
  const kept = (attachments ?? [])
    .filter((attachment) => caps.attachments.mediaTypes.includes(attachment.mediaType))
    .slice(0, caps.attachments.max)
  const buttons = (actions ?? []).slice(0, caps.actions)
  return {
    ...rest,
    body: bodyDelivered ? body : '',
    ...(bodyDelivered && blocks !== undefined ? { blocks } : {}),
    ...(caps.text?.title === false || notification.title === undefined
      ? { title: undefined }
      : { title: notification.title }),
    ...(kept.length > 0 ? { attachments: kept } : {}),
    ...(buttons.length > 0 ? { actions: buttons } : {}),
    ...(level !== undefined && caps.levels.some((known) => known.id === level) ? { level } : {}),
    ...(caps.sound && sound !== undefined ? { sound } : {}),
    ...(caps.clickUrl && clickUrl !== undefined ? { clickUrl } : {}),
  }
}
