import { randomUUID } from 'node:crypto'
import {
  type AttachmentMediaType,
  type BucketGlyph,
  type BucketImage,
  bucketImagePushRef,
  NOTIFICATION_CATEGORY_SPECS,
  type NotificationCategory,
  type NotificationSchema,
  type TypedPushAction,
} from '@dominevo/types'
import type { z } from 'zod'
import { PERSONAL_DEVICES_ROUTE_ID } from '../notify/app-kind-icon.js'
import { MORE_ROUTE_BASE } from './more-route.js'
import { type MoreStore, newMoreRef } from './more-store.js'
import { encryptWithPublicKey } from './envelope-encryptor.js'
import { PUSH_EXPIRY_PLAIN_KEY, pushCollapseIdOf, pushExpirationOf } from './push-ttl.js'
import type { RelayPayload } from './relay-client.js'

/** The canonical notification, after the cap's validation. */
export type CanonicalNotification = z.infer<typeof NotificationSchema>

/** The relay refuses a payload over 4096 bytes; stay under it with a margin. */
export const RELAY_PAYLOAD_BUDGET_BYTES = 3900
/** Shown by the OS when the phone's extension cannot open the envelope: it says nothing private. */
export const NEUTRAL_ALERT_TITLE = 'Dominevo'
const MAX_THREAD_ID_LENGTH = 128

/** One action button as the phone's `ActionModel` reads it (`type`, `value`, `title`). */
interface PlainAction {
  readonly type: 'NAVIGATE' | 'BACKGROUND_CALL'
  readonly value: string
  readonly title: string
  readonly destructive?: boolean
  readonly authenticationRequired?: boolean
}

/**
 * A typed action: no URL and no title on the wire (the phone words it locally), answered by the
 * hub's push-action route with the capability `k` the push carries (planning#1263).
 */
type TypedPlainAction = TypedPushAction

/** What a phone that answers typed actions needs: the hub it posts to and the capability. */
export interface TypedActionAccess {
  /** The `publicEndpoint` base, an https origin without a trailing slash. */
  readonly hub: string
  /** The stateless capability of THIS notification for THIS person. */
  readonly k: string
}

/**
 * What the phone needs to file a push under its sender: the category's id (a system bucket id, so
 * the shipped extension keeps working), the name this user sees, icon and colour. A push to a
 * personal group also names the group as the subtitle (planning#1042).
 */
export interface BucketPushIdentity {
  readonly id: string
  readonly name: string
  /** Absent: the face has no icon, and the phone draws the sender's initials. */
  readonly glyph?: BucketGlyph
  /** An image drawn in place of the glyph (planning#1281); the push says `asset:<hash>`. */
  readonly image?: BucketImage
  readonly color: string
  readonly subtitle?: string
}

/** The `bi` of a face: its image when it has one, else its glyph, else nothing. */
export function bucketIconRef(
  face: Pick<BucketPushIdentity, 'glyph' | 'image'>,
): string | undefined {
  if (face.image !== undefined) return bucketImagePushRef(face.image)
  return face.glyph === undefined ? undefined : `glyph:${face.glyph}`
}

/**
 * The category whose face a per-phone push wears: `media` is folded into Detections for the
 * operator's eye, while the type keeps it (addon event kinds and stored rules still name it).
 */
export function pushFaceCategoryOf(category: NotificationCategory): NotificationCategory {
  return category === 'media' ? 'detections' : category
}

/** The sender identity of a category, with an optional group subtitle and a name this user gave it. */
export function categoryPushIdentity(
  category: NotificationCategory,
  options: { readonly subtitle?: string; readonly name?: string } = {},
): BucketPushIdentity {
  const spec = NOTIFICATION_CATEGORY_SPECS[category]
  return {
    id: spec.id,
    name: options.name ?? spec.label,
    ...(spec.glyph === undefined ? {} : { glyph: spec.glyph }),
    color: spec.color,
    ...(options.subtitle === undefined ? {} : { subtitle: options.subtitle }),
  }
}

/** The plaintext the phone's extension opens: the push-kit keys. */
interface PlainPayload {
  readonly bid?: string
  readonly bn?: string
  readonly bi?: string
  readonly bc?: string
  /** The group the message was sent to, shown under the sender. */
  readonly sub?: string
  readonly tit?: string
  readonly bdy: string
  readonly att?: readonly string[]
  readonly tap?: { readonly type: 'NAVIGATE'; readonly value: string }
  readonly act?: readonly (PlainAction | TypedPlainAction)[]
  /** The hub a typed action posts to, sealed with `k`. */
  readonly h?: string
  /** The capability of a typed action (`n` + person + expiry), one per notification. */
  readonly k?: string
  /** Where the phone fetches the full content this trimmed push left out (one shot). */
  readonly more?: string
  /** UTC epoch seconds after which the phone's extension drops this push (`apns-expiration`'s twin). */
  readonly [PUSH_EXPIRY_PLAIN_KEY]?: number
}

/**
 * Buttons stay signed, expiring links (the notifier does the same): a button that reaches its
 * url by navigation opens it, one that does not interrupt posts to it in the background.
 * A confirm button with an `unlock` url runs that url after the phone's own unlock.
 */
function actionsOf(
  notification: CanonicalNotification,
  typed: TypedActionAccess | undefined,
): (PlainAction | TypedPlainAction)[] {
  const actions: (PlainAction | TypedPlainAction)[] = []
  for (const action of notification.actions ?? []) {
    if (typed !== undefined && action.typed !== undefined) {
      actions.push(action.typed)
      continue
    }
    if (action.unlock !== undefined) {
      actions.push({
        type: 'BACKGROUND_CALL',
        value: `POST::${action.unlock.url}`,
        title: action.label,
        destructive: action.destructive === true,
        authenticationRequired: true,
      })
    } else if (action.url !== undefined) {
      actions.push(
        action.mode === 'background'
          ? {
              type: 'BACKGROUND_CALL',
              value: `POST::${action.url}`,
              title: action.label,
              destructive: action.destructive === true,
            }
          : {
              type: 'NAVIGATE',
              value: action.url,
              title: action.label,
              destructive: action.destructive === true,
            },
      )
    }
  }
  return actions
}

/** A live page is shown by the phone, so it must be a secure web page. Never fetched here. */
function isHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}

/** The `att` prefix of each media type. `live-grant` is written `LIVE_GRANT`, the phone's name for it. */
function attPrefix(mediaType: AttachmentMediaType): string {
  return mediaType.toUpperCase().replace('-', '_')
}

/** The live entries: a page or an exchange link the phone opens, never media it downloads. */
function isLiveEntry(item: string): boolean {
  return item.startsWith('LIVE:') || item.startsWith('LIVE_GRANT:')
}

function attachmentsOf(notification: CanonicalNotification): string[] {
  const items: string[] = []
  for (const attachment of notification.attachments ?? []) {
    if (attachment.url === undefined) continue
    const live = attachment.mediaType === 'live' || attachment.mediaType === 'live-grant'
    if (live && !isHttpsUrl(attachment.url)) continue
    items.push(`${attPrefix(attachment.mediaType)}:${attachment.url}`)
  }
  return items
}

/** Canonical priority 1..5 to the iOS interruption level. Critical is never sent (the relay refuses it). */
function interruptionLevelOf(priority: number): 'passive' | 'active' | 'time-sensitive' {
  if (priority <= 2) return 'passive'
  return priority >= 4 ? 'time-sensitive' : 'active'
}

/** The entries with only the first `keep` media kept (the live entries all stay), in their order. */
function keepFirstMedia(items: readonly string[], keep: number): string[] {
  let seen = 0
  return items.filter((item) => {
    if (isLiveEntry(item)) return true
    seen += 1
    return seen <= keep
  })
}

/** Delete rides with the typed entries, never alone and never on a push the phone cannot answer. */
function offersDelete(
  rulesAct: readonly (PlainAction | TypedPlainAction)[],
  typed: TypedActionAccess | undefined,
): boolean {
  return typed !== undefined && rulesAct.some((a) => 't' in a)
}

/**
 * The plaintext in shrinking steps: the full one first, then the media dropped one at a time from
 * the tail (the first still survives longest) down to the live entries only, then without any
 * attachment, then without every rule button but the first, then without the rule buttons, and
 * only then without the typed Delete, then with a cut body. Media and heavy fields go before any
 * typed action: Delete costs a few bytes and says nothing of the content. The hub never
 * falls back to sending the text in the clear.
 */
export function shrinkingPlaintexts(
  notification: CanonicalNotification,
  bucket?: BucketPushIdentity,
  expiration?: number,
  more?: string,
  typed?: TypedActionAccess,
): PlainPayload[] {
  return shrinkingSteps(notification, bucket, expiration, more, typed).map((step) => step.plain)
}

/** One shrink step: its name, what it drops against the full push, and the plaintext. */
export interface ShrinkStep {
  readonly name: string
  readonly dropped: readonly string[]
  readonly plain: PlainPayload
}

export function shrinkingSteps(
  notification: CanonicalNotification,
  bucket?: BucketPushIdentity,
  expiration?: number,
  more?: string,
  typed?: TypedActionAccess,
): ShrinkStep[] {
  const tit = notification.title
  const att = attachmentsOf(notification)
  const rulesAct = actionsOf(notification, typed)
  // Every push that carries typed actions also carries Delete, after the rule's own buttons.
  // It is the LAST action the budget gives up, after every media entry.
  const deleteEntry: TypedPlainAction = { t: 'DELETE' }
  const hasDelete = offersDelete(rulesAct, typed)
  const act = hasDelete ? [...rulesAct, deleteEntry] : rulesAct
  const tap =
    notification.clickUrl === undefined
      ? undefined
      : ({ type: 'NAVIGATE', value: notification.clickUrl } as const)
  const icon = bucket === undefined ? undefined : bucketIconRef(bucket)
  const make = (parts: {
    body: string
    att: readonly string[]
    act: readonly (PlainAction | TypedPlainAction)[]
    tap: boolean
    /** The name, icon and colour go before the id does: the id is what files the push under its bucket. */
    bucketLook?: boolean
  }): PlainPayload => ({
    ...(bucket === undefined ? {} : { bid: bucket.id }),
    ...(bucket === undefined || parts.bucketLook === false
      ? {}
      : {
          bn: bucket.name,
          ...(icon === undefined ? {} : { bi: icon }),
          bc: bucket.color,
          ...(bucket.subtitle === undefined ? {} : { sub: bucket.subtitle }),
        }),
    ...(expiration === undefined ? {} : { [PUSH_EXPIRY_PLAIN_KEY]: expiration }),
    ...(tit === undefined ? {} : { tit }),
    bdy: parts.body,
    ...(parts.att.length === 0 ? {} : { att: parts.att }),
    ...(parts.act.length === 0 ? {} : { act: parts.act }),
    // `h` and `k` ride with the typed entries only, so a step that sheds them sheds both.
    ...(typed !== undefined && parts.act.some((a) => 't' in a) ? { h: typed.hub, k: typed.k } : {}),
    ...(parts.tap && tap !== undefined ? { tap } : {}),
  })
  const body = notification.body
  const mediaCount = att.filter((item) => !isLiveEntry(item)).length
  const typedTail = hasDelete ? [deleteEntry] : []
  const step = (name: string, dropped: readonly string[], plain: PlainPayload): ShrinkStep => ({
    name,
    dropped,
    plain,
  })
  const steps: ShrinkStep[] = []
  for (let keep = mediaCount; keep >= 0; keep -= 1) {
    const cut = mediaCount - keep
    steps.push(
      step(
        cut === 0 ? 'full' : `media-kept-${keep}`,
        cut === 0 ? [] : [`media x${cut}`],
        make({ body, att: keepFirstMedia(att, keep), act, tap: true }),
      ),
    )
  }
  const noAtt = ['all attachments']
  steps.push(
    step('no-attachments', noAtt, make({ body, att: [], act, tap: true })),
    step(
      'first-rule-button-only',
      [...noAtt, 'rule buttons after the first'],
      make({ body, att: [], act: [...rulesAct.slice(0, 1), ...typedTail], tap: true }),
    ),
    ...(hasDelete
      ? [
          step(
            'typed-only',
            [...noAtt, 'every rule button'],
            make({ body, att: [], act: typedTail, tap: true }),
          ),
        ]
      : []),
    step(
      'no-actions',
      [...noAtt, 'every action', ...(hasDelete ? ['Delete'] : [])],
      make({ body, att: [], act: [], tap: true }),
    ),
    step(
      'body-600',
      [...noAtt, 'every action', 'tap url', 'body past 600 chars'],
      make({ body: body.slice(0, 600), att: [], act: [], tap: false }),
    ),
    step(
      'body-200',
      [...noAtt, 'every action', 'tap url', 'body past 200 chars'],
      make({ body: body.slice(0, 200), att: [], act: [], tap: false }),
    ),
    ...(bucket === undefined
      ? []
      : [
          step(
            'no-bucket-look',
            [...noAtt, 'every action', 'tap url', 'body past 200 chars', 'bucket name and icon'],
            make({ body: body.slice(0, 200), att: [], act: [], tap: false, bucketLook: false }),
          ),
        ]),
  )
  // Every trimmed step points at the full content; the first (full) one never does.
  return more === undefined
    ? steps
    : steps.map((entry, index) =>
        index === 0 ? entry : { ...entry, plain: { ...entry.plain, more } },
      )
}

/** The media prefixes the first `step` shrink steps cut, in the order they were cut (tail first). */
function cutMediaOf(notification: CanonicalNotification, step: number): string[] {
  const media = attachmentsOf(notification).filter((item) => !isLiveEntry(item))
  const cuts = Math.min(step, media.length)
  return media
    .slice(media.length - cuts)
    .reverse()
    .map((item) => item.slice(0, item.indexOf(':')))
}

export interface BuiltRelayPush {
  readonly payload: RelayPayload
  readonly priority: 5 | 10
  /** `apns-expiration`: UTC epoch seconds after which the push service drops the push. */
  readonly expiration: number
  /** `apns-collapse-id` (rule + device); absent when the push names no rule or no device. */
  readonly collapseId?: string
  /** What was left out to fit the budget, for the log. */
  readonly trimmed: boolean
  /** The media entries the shrink cut (prefix and position), bottom first, for the log. */
  readonly cutMedia: readonly string[]
  /** The shrink step that fit, and what it dropped against the full push, for the log. */
  readonly step: { readonly name: string; readonly dropped: readonly string[] }
  /** A trimmed push: was the full content parked for the phone to fetch, and if not why. */
  readonly fallback: MoreFallback
}

/** `not-trimmed`: nothing to fall back from. */
export type MoreFallback =
  | { readonly parked: true; readonly url: string }
  | {
      readonly parked: false
      readonly reason: 'not-trimmed' | 'no-store' | 'no-base' | 'too-big-with-link'
    }

/** Where trimmed content is parked, and the hub address a phone fetches it from. */
export interface MoreTarget {
  readonly store: MoreStore
  readonly deviceId: number
  /** The hub's `publicEndpoint` base, an https origin; null = none usable. */
  readonly baseUrl: string | null
}

/** The route the phone fetches; the addon route prefix plus `/more/<ref>`. */
export const MORE_URL_PREFIX = `/addon/${PERSONAL_DEVICES_ROUTE_ID}${MORE_ROUTE_BASE}/`

/**
 * The OS groups a notification by `thread-id`: the bucket (a bucket push stays grouped by it), the
 * caller's tag, the camera it is about (so its alerts stack and the app can clear them when it
 * opens that camera), then the phone itself.
 */
function threadIdOf(
  notification: CanonicalNotification,
  input: { readonly bucket?: BucketPushIdentity; readonly threadId: string },
): string {
  if (input.bucket !== undefined) return input.bucket.id
  if (notification.tag !== undefined) return notification.tag
  if (notification.deviceId !== undefined) return `device-${notification.deviceId}`
  return input.threadId
}

export class PayloadTooLargeError extends Error {
  constructor() {
    super('the notification does not fit the relay payload budget even when trimmed')
    this.name = 'PayloadTooLargeError'
  }
}

/**
 * Builds the relay request for one phone: the plaintext sealed with the phone's public key under
 * `e`, a neutral alert, a thread id, and the notification id `n` (a string, the relay's rule).
 * Throws `EnvelopeKeyError` for a key that cannot seal, and {@link PayloadTooLargeError}.
 */
export async function buildRelayPush(input: {
  readonly notification: CanonicalNotification
  readonly publicKeyJwk: string
  /** Fingerprint of THAT key (never a previous one); written to `f`. */
  readonly keyFingerprint: string
  readonly threadId: string
  readonly notificationId?: string
  /** A bucket message: its identity is sealed, and its id is the thread. */
  readonly bucket?: BucketPushIdentity
  /** The clock, for the expiry; the service passes its own. */
  readonly nowMs?: number
  /** Where the full content is parked when the push has to be trimmed. Absent: a plain trim. */
  readonly more?: MoreTarget
  /** Typed actions answered by the hub; absent: every action is a URL button, as before. */
  readonly typed?: TypedActionAccess
}): Promise<BuiltRelayPush> {
  const { notification } = input
  const expiration = pushExpirationOf(notification, input.nowMs ?? Date.now())
  const collapseId = pushCollapseIdOf(notification)
  const aps: Record<string, unknown> = {
    alert: { title: NEUTRAL_ALERT_TITLE },
    'mutable-content': 1,
    'thread-id': threadIdOf(notification, input).slice(0, MAX_THREAD_ID_LENGTH),
    'interruption-level': interruptionLevelOf(notification.priority),
  }
  if (notification.sound !== undefined) aps.sound = notification.sound
  const n = input.notificationId ?? randomUUID()
  const base = input.more?.baseUrl
  const ref = base == null ? undefined : newMoreRef()
  const moreUrl =
    ref === undefined || base == null
      ? undefined
      : `${base.replace(/\/+$/, '')}${MORE_URL_PREFIX}${ref}`
  const attempt = async (withMore: boolean): Promise<BuiltRelayPush | null> => {
    const url = withMore ? moreUrl : undefined
    const steps = shrinkingSteps(notification, input.bucket, expiration, url, input.typed)
    let fullSealed: string | undefined
    for (const [index, shrink] of steps.entries()) {
      const plain = shrink.plain
      const trimStep = index
      const e = await encryptWithPublicKey(JSON.stringify(plain), input.publicKeyJwk)
      if (index === 0) fullSealed = e
      const payload: RelayPayload = { aps, e, n, f: input.keyFingerprint }
      if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > RELAY_PAYLOAD_BUDGET_BYTES) continue
      let fallback: MoreFallback = { parked: false, reason: 'not-trimmed' }
      if (trimStep > 0) {
        if (input.more === undefined) fallback = { parked: false, reason: 'no-store' }
        else if (moreUrl === undefined) fallback = { parked: false, reason: 'no-base' }
        else if (url === undefined) fallback = { parked: false, reason: 'too-big-with-link' }
        else if (ref === undefined || fullSealed === undefined) {
          fallback = { parked: false, reason: 'no-base' }
        } else {
          input.more.store.park(ref, {
            deviceId: input.more.deviceId,
            sealed: fullSealed,
            expiresAtMs: expiration * 1000,
          })
          fallback = { parked: true, url }
        }
      }
      return {
        fallback,
        payload,
        priority: notification.priority <= 2 ? 5 : 10,
        expiration,
        ...(collapseId === undefined ? {} : { collapseId }),
        trimmed: trimStep > 0,
        step: { name: shrink.name, dropped: shrink.dropped },
        cutMedia: cutMediaOf(notification, trimStep),
      }
    }
    return null
  }
  const withLink = await attempt(true)
  if (withLink !== null) return withLink
  // The link itself can be what tips the last step over: a plain trim is better than a drop.
  const plain = moreUrl === undefined ? null : await attempt(false)
  if (plain !== null) return plain
  throw new PayloadTooLargeError()
}
