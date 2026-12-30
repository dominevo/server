import {
  artifactPushRef,
  type AttachmentMediaType,
  type NotificationAlarmAction,
  type NotificationFace,
  type NotificationGlyph,
  type NotificationOpen,
  type NotificationOpensOn,
  type FaceImage,
  faceImagePushRef,
  isDeliveryRef,
  mintDeliveryRef,
  type NotificationSchema,
  type TypedPushAction,
} from '@dominevo/types'
import type { z } from 'zod'
import { PUSH_DELIVERY_PREFIX, PUSH_DELIVERY_SEGMENT } from './delivery-route.js'
import type { PushDeliveryStore } from './delivery-store.js'
import { encryptWithPublicKey } from './envelope-encryptor.js'
import {
  PUSH_EXPIRY_PLAIN_KEY,
  pushCollapseIdOf,
  pushExpirationOf,
  pushKindOf,
  pushTtlSecondsOf,
} from './push-ttl.js'
import {
  type PushLiveEntry,
  SECOND_LIVE,
  isLiveEntry,
  keepFirstMedia,
  liveField,
  withFirstLiveOnly,
} from './push-live-cameras.js'
import type { RelayPayload } from './relay-client.js'

/** The canonical notification, after the cap's validation. */
export type CanonicalNotification = z.infer<typeof NotificationSchema>

/** The relay refuses a payload over 4096 bytes; stay under it with a margin. */
export const RELAY_PAYLOAD_BUDGET_BYTES = 3900
/** Shown by the OS when the phone's extension cannot open the envelope: it says nothing private. */
export const NEUTRAL_ALERT_TITLE = 'Dominevo'
/**
 * The visible body beside the title: when iOS kills the extension (time or memory) or it cannot
 * open the envelope, the banner is this line, never a bare title. It names nothing: no camera,
 * no person, no rule. English is the fallback of the hub-language catalog line.
 */
export const NEUTRAL_ALERT_BODY = 'New notification, open the app to see it'
const MAX_THREAD_ID_LENGTH = 128

/**
 * A rule button: no link on the wire. `c` is the code of the grant the hub holds for this button
 * (the last path segment of the link the notifier would have been given); the phone runs it
 * through the hub's action route with its device credential. `icon` is the button's
 * `NotificationActionIcon` name.
 */
interface PlainAction {
  readonly t: 'RULE'
  readonly c: string
  readonly title: string
  readonly icon?: string
  readonly destructive?: boolean
  readonly authenticationRequired?: boolean
  /** What an alarm button does; the first thing an oversized push gives up on a button. */
  readonly alarm?: NotificationAlarmAction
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
 * What the phone needs to file a push under its sender: the id of its group or category (a
 * category's id is one the shipped extension already knows), the name, icon and colour.
 */
export interface PushFace {
  readonly id: string
  readonly name: string
  /** Absent: the face has no icon, and the phone draws the sender's initials. */
  readonly glyph?: NotificationGlyph
  /** An image drawn in place of the glyph, sent as `artifact:<id>`. */
  readonly image?: FaceImage
  readonly color: string
}

/** The push face of a notification's sender face (a group's name, icon and colour). */
export function pushFaceOf(face: NotificationFace): PushFace {
  return {
    id: face.id,
    name: face.name,
    ...(face.glyph === undefined ? {} : { glyph: face.glyph }),
    ...(face.image === undefined ? {} : { image: face.image }),
    color: face.color,
  }
}

/** The `bi` of a face: its image when it has one, else its glyph, else nothing. */
export function faceIconRef(face: Pick<PushFace, 'glyph' | 'image'>): string | undefined {
  if (face.image !== undefined) return faceImagePushRef(face.image)
  return face.glyph === undefined ? undefined : `glyph:${face.glyph}`
}

/**
 * One media the notification offers, in the order of its `att` entries: `t` is the entry's prefix
 * (`IMAGE`, `GIF`, `VIDEO`, `AUDIO`), `bytes` its size when the hub knew it, `null` when not (never
 * 0). A watch greys out a clip too big to fetch from this, without fetching it.
 */
export interface PushMediaEntry {
  readonly t: string
  readonly bytes: number | null
}

/** What a phone wants to know about a push before it opens it (planning#1282 P4). */
export interface PushMeta {
  /** Epoch ms the hub sent the push. */
  readonly sentAt: number
  /** Seconds the push stays relevant (`PUSH_TTL_SECONDS` of its kind). */
  readonly ttl: number
  /** The event kind or category; absent when the notification names neither. */
  readonly kind?: string
  /** The camera's stream is built on demand and is asleep: a Live tap would wake it. Absent: unknown or not a camera. */
  readonly asleep?: boolean
  /** The numeric id of the device the notification is about (a camera, a lock, a sensor: the app resolves the kind); absent when it names no device. */
  readonly deviceId?: number
}

/** The plaintext the phone's extension opens: the push-kit keys. */
interface PlainPayload {
  readonly bid?: string
  readonly bn?: string
  readonly bi?: string
  readonly bc?: string
  readonly tit?: string
  readonly bdy: string
  readonly att?: readonly string[]
  /** The cameras of the `LIVE_GRANT` entries, in order; only when the push names them (D1321). */
  readonly live?: readonly PushLiveEntry[]
  /** The media kinds with their sizes; the last thing the budget gives up (see `shrinkingSteps`). */
  readonly media?: readonly PushMediaEntry[]
  readonly sentAt?: number
  readonly ttl?: number
  readonly kind?: string
  readonly asleep?: boolean
  readonly deviceId?: number
  readonly tap?: { readonly type: 'NAVIGATE'; readonly value: string }
  /** Where the phone's open button goes (planning#1441); the first thing given up, see `shrinkingSteps`. */
  readonly open?: NotificationOpen
  readonly act?: readonly (PlainAction | TypedPlainAction)[]
  /** The hub a typed action posts to, sealed with `k`. */
  readonly h?: string
  /** The capability of a typed action (`n` + person + expiry), one per notification. */
  readonly k?: string
  /** The hub path the phone fetches the full content this trimmed push left out from, with its device credential. */
  readonly more?: string
  /** The hub path of the review exchange (`review/<delivery>`); kept until the last shrink step. */
  readonly review?: string
  /** That path INSTEAD of `review`, for a review with no frame or no box; kept as long. */
  readonly reviewCount?: string
  /** What the opened notification shows first; absent = its first attachment. Kept as long as `review`. */
  readonly opensOn?: NotificationOpensOn
  /** The hub path of the content exchange (`content/<delivery>`); kept until the last shrink step. */
  readonly content?: string
  /**
   * Beside `content` alone: 1 = the body only repeats what the content draws, so an opened
   * notification that draws it does not show the body too. Absent = the body says something of its
   * own and stays.
   */
  readonly rep?: 1
  /** UTC epoch seconds after which the phone's extension drops this push (`apns-expiration`'s twin). */
  readonly [PUSH_EXPIRY_PLAIN_KEY]?: number
}

/** The code of a button: the grant id, the last path segment of its link. Empty is no code. */
export function actionCodeOf(url: string): string | undefined {
  const path = url.split('?')[0] ?? ''
  const last = path
    .split('/')
    .filter((segment) => segment.length > 0)
    .pop()
  if (last === undefined) return undefined
  try {
    return decodeURIComponent(last)
  } catch {
    return undefined
  }
}

/**
 * Rule buttons travel as a code, never a link; a typed action keeps `{t, v}`. A confirm button
 * with an `unlock` variant sends the unlock grant and asks the phone to unlock first. A button
 * that carries its own code and no link (a choice of a raised notification) travels as that code.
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
    const unlocked = action.unlock !== undefined
    const url = unlocked ? action.unlock?.url : action.url
    const code = action.code ?? (url === undefined ? undefined : actionCodeOf(url))
    if (code === undefined) continue
    actions.push({
      t: 'RULE',
      c: code,
      title: action.label,
      ...(action.icon !== undefined ? { icon: action.icon } : {}),
      ...(action.destructive === true ? { destructive: true } : {}),
      ...(unlocked ? { authenticationRequired: true } : {}),
      ...(action.alarm !== undefined ? { alarm: action.alarm } : {}),
    })
  }
  return actions
}

/** The entries with their alarm marker cut: only its device name, or the whole marker. */
function lighterAlarm(
  actions: readonly (PlainAction | TypedPlainAction)[],
  drop: 'device' | 'marker',
): (PlainAction | TypedPlainAction)[] {
  return actions.map((entry) => {
    if (entry.t !== 'RULE' || entry.alarm === undefined) return entry
    const { alarm, ...rest } = entry
    if (drop === 'marker') return rest
    const { device: _device, ...unnamed } = alarm
    return { ...rest, alarm: unnamed }
  })
}

/**
 * The entries without the mode buttons that stand beside another alarm button (planning#1550): the
 * other modes are an extra there, and never cost the notification a picture or one of its other
 * buttons. On a disarmed alarm the modes are all it offers, and they stay.
 */
function withoutModeChanges(
  actions: readonly (PlainAction | TypedPlainAction)[],
): readonly (PlainAction | TypedPlainAction)[] {
  const roleOf = (entry: PlainAction | TypedPlainAction): string | undefined =>
    entry.t === 'RULE' ? entry.alarm?.do : undefined
  const beside = actions.some((entry) => (roleOf(entry) ?? 'arm') !== 'arm')
  return beside ? actions.filter((entry) => roleOf(entry) !== 'arm') : actions
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:'
  } catch {
    return false
  }
}

/** The `att` prefix of each media type. `live-grant` is written `LIVE_GRANT`, the phone's name for it. */
function attPrefix(mediaType: AttachmentMediaType): string {
  return mediaType.toUpperCase().replace('-', '_')
}

/** The media whose body a phone can ask for again: it gets `<TYPE>_PENDING:artifact:<id>` meanwhile. */
const PENDING_TYPES: ReadonlySet<AttachmentMediaType> = new Set(['gif', 'image'])

function attachmentsOf(notification: CanonicalNotification): string[] {
  const items: string[] = []
  for (const attachment of notification.attachments ?? []) {
    if (attachment.pending === true) {
      if (attachment.artifactId === undefined || !PENDING_TYPES.has(attachment.mediaType)) continue
      const type = `${attPrefix(attachment.mediaType)}_PENDING`
      items.push(`${type}:${artifactPushRef(attachment.artifactId)}`)
      continue
    }
    // A hub artifact travels as `<TYPE>:artifact:<id>`: an opaque id the phone resolves with its
    // own credential, never a path (planning#1404).
    if (attachment.artifactId !== undefined) {
      items.push(`${attPrefix(attachment.mediaType)}:${artifactPushRef(attachment.artifactId)}`)
      continue
    }
    if (attachment.url === undefined) continue
    // A live PAGE is loaded by the phone as is: https only. A live reference and the media are
    // hub paths the phone resolves with its device credential, so they are forwarded unchanged.
    if (attachment.mediaType === 'live' && !isHttpsUrl(attachment.url)) continue
    items.push(`${attPrefix(attachment.mediaType)}:${attachment.url}`)
  }
  return items
}

/**
 * The media hand-over list: one entry per downloadable media, size or null. The phone matches it by
 * position to the finished media of `att`, so what is still being made is not in it.
 */
function mediaEntriesOf(notification: CanonicalNotification): PushMediaEntry[] {
  const entries: PushMediaEntry[] = []
  for (const attachment of notification.attachments ?? []) {
    if (attachment.url === undefined && attachment.artifactId === undefined) continue
    if (attachment.pending === true) continue
    if (
      attachment.mediaType === 'live' ||
      attachment.mediaType === 'live-grant' ||
      attachment.mediaType === 'controls-grant'
    ) {
      continue
    }
    entries.push({ t: attPrefix(attachment.mediaType), bytes: attachment.sizeBytes ?? null })
  }
  return entries
}

/** A device id on the wire is a positive integer; anything else is "names no device". */
function isDeviceId(value: number | undefined): value is number {
  return value !== undefined && Number.isInteger(value) && value > 0
}

/** Canonical priority 1..5 to the iOS interruption level. Critical is never sent (the relay refuses it). */
function interruptionLevelOf(priority: number): 'passive' | 'active' | 'time-sensitive' {
  if (priority <= 2) return 'passive'
  return priority >= 4 ? 'time-sensitive' : 'active'
}

/** A typed entry (`SNOOZE`, `DELETE`...) is answered by the hub's public route; a rule button is not. */
function isTypedEntry(entry: PlainAction | TypedPlainAction): boolean {
  return entry.t !== 'RULE'
}

/** Delete rides with the typed entries, never alone and never on a push the phone cannot answer. */
function offersDelete(
  rulesAct: readonly (PlainAction | TypedPlainAction)[],
  typed: TypedActionAccess | undefined,
): boolean {
  return typed !== undefined && rulesAct.some(isTypedEntry)
}

/**
 * The plaintext in shrinking steps: the full one first, then the open target, then the device
 * name of the alarm buttons, then their whole `alarm` marker (every button, title and icon stays;
 * an app without the marker shows them as plain buttons), then the other modes offered beside
 * Disarm or Arm anyway, then the second camera's live view, then the media dropped one at a time from
 * the tail (the first still survives longest) down to the live entries only, then without any
 * attachment, then without every rule button but the first (Disarm, when there is one: it outlives
 * every other button, Delete included), then without the rule buttons, and
 * only then without the typed Delete, then with a cut body. Media and heavy fields go before any
 * typed action: Delete costs a few bytes and says nothing of the content. The `media` list (kind
 * and size per media) and the push meta (`sentAt`, `ttl`, `kind`, `asleep`, `deviceId`) are small and ride
 * through every step above; past the body cut and the face look they go in that order, meta
 * first and the media list last, so a watch still knows what it could fetch. The hub never
 * falls back to sending the text in the clear.
 */
export function shrinkingPlaintexts(
  notification: CanonicalNotification,
  face?: PushFace,
  expiration?: number,
  more?: string,
  typed?: TypedActionAccess,
  meta?: PushMeta,
): PlainPayload[] {
  return shrinkingSteps(notification, face, expiration, more, typed, meta).map((step) => step.plain)
}

/** One shrink step: its name, what it drops against the full push, and the plaintext. */
export interface ShrinkStep {
  readonly name: string
  readonly dropped: readonly string[]
  readonly plain: PlainPayload
  /** Costs the phone nothing it shows: the push is not "trimmed" and no `more` pointer rides on it. */
  readonly lossless?: boolean
  /** Gives up something, but no media entry. */
  readonly keepsMedia?: boolean
}

export function shrinkingSteps(
  notification: CanonicalNotification,
  face?: PushFace,
  expiration?: number,
  more?: string,
  typed?: TypedActionAccess,
  meta?: PushMeta,
): ShrinkStep[] {
  const tit = notification.title
  const att = attachmentsOf(notification)
  const mediaList = mediaEntriesOf(notification)
  const markedAct = actionsOf(notification, typed)
  const rulesAct = lighterAlarm(markedAct, 'marker')
  // Every push that carries typed actions also carries Delete, after the rule's own buttons.
  // The budget gives it up after every media entry, and last of the buttons but Disarm.
  const deleteEntry: TypedPlainAction = { t: 'DELETE' }
  const hasDelete = offersDelete(rulesAct, typed)
  const withDelete = (
    entries: readonly (PlainAction | TypedPlainAction)[],
  ): readonly (PlainAction | TypedPlainAction)[] =>
    hasDelete ? [...entries, deleteEntry] : entries
  const leanMarked = withoutModeChanges(markedAct)
  const leanAct = lighterAlarm(leanMarked, 'marker')
  const act = withDelete(leanAct)
  // The buttons go down to one, then none. That one is Disarm wherever it stands in the list, and
  // then Delete goes before it too.
  const disarmAt = leanMarked.findIndex(
    (entry) => entry.t === 'RULE' && entry.alarm?.do === 'disarm',
  )
  const lastRule = leanAct.slice(Math.max(disarmAt, 0), Math.max(disarmAt, 0) + 1)
  const alarms = markedAct.flatMap((entry) =>
    entry.t === 'RULE' && entry.alarm !== undefined ? [entry.alarm] : [],
  )
  const tap =
    notification.clickUrl === undefined
      ? undefined
      : ({ type: 'NAVIGATE', value: notification.clickUrl } as const)
  const icon = face === undefined ? undefined : faceIconRef(face)
  const make = (parts: {
    body: string
    att: readonly string[]
    act: readonly (PlainAction | TypedPlainAction)[]
    tap: boolean
    /** The open target rides on the full push only; every later step has given it up. */
    open?: boolean
    /** The name, icon and colour go before the id does: the id is what files the push under its face. */
    faceLook?: boolean
    /** `sentAt`, `ttl`, `kind`, `asleep`, `deviceId`: given up before the media list is. */
    meta?: boolean
    /** The media kinds and sizes: the last field the budget gives up. */
    mediaList?: boolean
    /** The review exchange path: kept by every step but the last, which has nothing left to give. */
    review?: boolean
    /** What the opened notification shows first: kept by every step but the last. */
    opensOn?: boolean
    /** The content exchange path: kept by every step but the last, like the review path. */
    content?: boolean
  }): PlainPayload => ({
    ...liveField(notification.attachments ?? [], parts.att),
    ...(face === undefined ? {} : { bid: face.id }),
    ...(face === undefined || parts.faceLook === false
      ? {}
      : {
          bn: face.name,
          ...(icon === undefined ? {} : { bi: icon }),
          bc: face.color,
        }),
    ...(expiration === undefined ? {} : { [PUSH_EXPIRY_PLAIN_KEY]: expiration }),
    ...(meta === undefined || parts.meta === false
      ? {}
      : {
          sentAt: meta.sentAt,
          ttl: meta.ttl,
          ...(meta.kind === undefined ? {} : { kind: meta.kind }),
          ...(meta.asleep === undefined ? {} : { asleep: meta.asleep }),
          ...(meta.deviceId === undefined ? {} : { deviceId: meta.deviceId }),
        }),
    ...(parts.review === false || notification.review === undefined
      ? {}
      : { review: notification.review }),
    ...(parts.review === false || notification.reviewCount === undefined
      ? {}
      : { reviewCount: notification.reviewCount }),
    ...(parts.opensOn === false || notification.opensOn === undefined
      ? {}
      : { opensOn: notification.opensOn }),
    ...(parts.content === false || notification.content === undefined
      ? {}
      : {
          content: notification.content,
          ...(notification.closed === undefined ? {} : { rep: 1 as const }),
        }),
    ...(parts.mediaList === false || mediaList.length === 0 ? {} : { media: mediaList }),
    ...(tit === undefined ? {} : { tit }),
    bdy: parts.body,
    ...(parts.att.length === 0 ? {} : { att: parts.att }),
    ...(parts.act.length === 0 ? {} : { act: parts.act }),
    // `h` and `k` ride with the typed entries only, so a step that sheds them sheds both.
    ...(typed !== undefined && parts.act.some(isTypedEntry) ? { h: typed.hub, k: typed.k } : {}),
    ...(parts.tap && tap !== undefined ? { tap } : {}),
    ...(parts.open === true && notification.open !== undefined ? { open: notification.open } : {}),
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
  const whole = { body, att, tap: true }
  steps.push(step('full', [], make({ ...whole, act: withDelete(markedAct), open: true })))
  // What costs the phone nothing it shows goes first: the open target, then the alarm marker.
  const lossless = (name: string, dropped: string, entries: typeof markedAct): void => {
    steps.push({
      ...step(name, [dropped], make({ ...whole, act: withDelete(entries) })),
      lossless: true,
    })
  }
  if (notification.open !== undefined) lossless('no-open', 'open target', markedAct)
  if (alarms.some((alarm) => alarm.device !== undefined)) {
    lossless('no-alarm-device', 'alarm device name', lighterAlarm(markedAct, 'device'))
  }
  if (alarms.length > 0) lossless('no-alarm-marker', 'alarm marker', rulesAct)
  if (leanMarked.length < markedAct.length) {
    steps.push({
      ...step('no-mode-change', ['other alarm modes'], make({ ...whole, act })),
      keepsMedia: true,
    })
  }
  const oneLive = withFirstLiveOnly(att)
  if (oneLive.length < att.length) {
    steps.push({
      ...step('no-second-live', [SECOND_LIVE], make({ body, att: oneLive, act, tap: true })),
      keepsMedia: true,
    })
  }
  for (let keep = mediaCount - 1; keep >= 0; keep -= 1) {
    steps.push(
      step(
        `media-kept-${keep}`,
        [`media x${mediaCount - keep}`],
        make({ body, att: keepFirstMedia(oneLive, keep), act, tap: true }),
      ),
    )
  }
  const noAtt = ['all attachments']
  steps.push(
    step('no-attachments', noAtt, make({ body, att: [], act, tap: true })),
    step(
      'first-rule-button-only',
      [...noAtt, disarmAt < 0 ? 'rule buttons after the first' : 'rule buttons but Disarm'],
      make({
        body,
        att: [],
        act: [...lastRule, ...typedTail],
        tap: true,
      }),
    ),
    ...(hasDelete
      ? [
          disarmAt < 0
            ? step(
                'typed-only',
                [...noAtt, 'every rule button'],
                make({ body, att: [], act: typedTail, tap: true }),
              )
            : step(
                'disarm-only',
                [...noAtt, 'rule buttons but Disarm', 'Delete'],
                make({ body, att: [], act: lastRule, tap: true }),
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
    ...(face === undefined
      ? []
      : [
          step(
            'no-face-look',
            [...noAtt, 'every action', 'tap url', 'body past 200 chars', 'sender name and icon'],
            make({
              body: body.slice(0, 200),
              att: [],
              act: [],
              tap: false,
              faceLook: false,
            }),
          ),
        ]),
    step(
      'no-push-meta',
      [
        ...noAtt,
        'every action',
        'tap url',
        'body past 200 chars',
        'face look',
        'sentAt/ttl/kind/asleep/deviceId',
      ],
      make({
        body: body.slice(0, 200),
        att: [],
        act: [],
        tap: false,
        faceLook: false,
        meta: false,
      }),
    ),
    step(
      'no-media-list',
      [
        ...noAtt,
        'every action',
        'tap url',
        'body past 200 chars',
        'face look',
        'push meta',
        'media list',
        'review exchange',
        'what it opens on',
        'content exchange',
      ],
      make({
        body: body.slice(0, 200),
        att: [],
        act: [],
        tap: false,
        faceLook: false,
        meta: false,
        mediaList: false,
        review: false,
        opensOn: false,
        content: false,
      }),
    ),
  )
  // Every trimmed step points at the full content; the first (full) one never does.
  return more === undefined
    ? steps
    : steps.map((entry, index) =>
        index === 0 || entry.lossless === true
          ? entry
          : { ...entry, plain: { ...entry.plain, more } },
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
  | { readonly parked: true; readonly path: string }
  | {
      readonly parked: false
      readonly reason: 'not-trimmed' | 'no-store'
    }

/** Where a trimmed push's full content is kept for its phone. */
export interface MoreTarget {
  readonly store: PushDeliveryStore
  readonly deviceId: number
  /** The phone's owner: the only person the kept payload opens for. */
  readonly ownerUserId: string
}

/** The hub path of a delivery's full payload: the phone prepends the addon's route prefix. */
export function deliveryPathOf(deliveryRef: string): string {
  return `${PUSH_DELIVERY_PREFIX}/${PUSH_DELIVERY_SEGMENT}/${deliveryRef}`
}

/**
 * The OS groups a notification by `thread-id`: the sender's face id (a group's pushes stay together), the
 * caller's tag, the camera it is about (so its alerts stack and the app can clear them when it
 * opens that camera), then the phone itself.
 */
function threadIdOf(
  notification: CanonicalNotification,
  input: { readonly face?: PushFace; readonly threadId: string },
): string {
  if (input.face !== undefined) return input.face.id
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
  /** Another notification is kept in front on this phone: listed only, sent as promptly as ever. */
  readonly quiet?: boolean
  readonly publicKeyJwk: string
  /** Fingerprint of THAT key (never a previous one); written to `f`. */
  readonly keyFingerprint: string
  readonly threadId: string
  readonly notificationId?: string
  /** A face message: its identity is sealed, and its id is the thread. */
  readonly face?: PushFace
  /** The clock, for the expiry; the service passes its own. */
  readonly nowMs?: number
  /** Where the full content is parked when the push has to be trimmed. Absent: a plain trim. */
  readonly more?: MoreTarget
  /** Typed actions answered by the hub; absent: every action is a URL button, as before. */
  readonly typed?: TypedActionAccess
  /** The camera's on-demand stream is asleep (a Live tap wakes it); absent: unknown or not a camera. */
  readonly asleep?: boolean
  /** The neutral visible body in the hub's language; absent: {@link NEUTRAL_ALERT_BODY}. */
  readonly alertBody?: string
}): Promise<BuiltRelayPush> {
  const { notification } = input
  const nowMs = input.nowMs ?? Date.now()
  const expiration = pushExpirationOf(notification, nowMs)
  const kind = pushKindOf(notification)
  const meta: PushMeta = {
    sentAt: nowMs,
    ttl: pushTtlSecondsOf(notification),
    ...(kind === undefined ? {} : { kind }),
    ...(input.asleep === undefined ? {} : { asleep: input.asleep }),
    ...(isDeviceId(notification.deviceId) ? { deviceId: notification.deviceId } : {}),
  }
  const collapseId = pushCollapseIdOf(notification)
  const aps: Record<string, unknown> = {
    alert: { title: NEUTRAL_ALERT_TITLE, body: input.alertBody ?? NEUTRAL_ALERT_BODY },
    'mutable-content': 1,
    'thread-id': threadIdOf(notification, input).slice(0, MAX_THREAD_ID_LENGTH),
    'interruption-level':
      input.quiet === true ? 'passive' : interruptionLevelOf(notification.priority),
  }
  if (notification.sound !== undefined && input.quiet !== true) aps.sound = notification.sound
  // `n` is always an opaque delivery reference: the one the notification centre minted, or a
  // fresh one for a push no delivery stands behind. The parked path is built from it alone.
  const n =
    input.notificationId !== undefined && isDeliveryRef(input.notificationId)
      ? input.notificationId
      : mintDeliveryRef()
  const path = input.more === undefined ? undefined : deliveryPathOf(n)
  const steps = shrinkingSteps(notification, input.face, expiration, path, input.typed, meta)
  let fullSealed: string | undefined
  for (const [index, shrink] of steps.entries()) {
    const e = await encryptWithPublicKey(JSON.stringify(shrink.plain), input.publicKeyJwk)
    if (index === 0) fullSealed = e
    const payload: RelayPayload = { aps, e, n, f: input.keyFingerprint }
    if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > RELAY_PAYLOAD_BUDGET_BYTES) continue
    let fallback: MoreFallback = { parked: false, reason: 'not-trimmed' }
    const lossless = shrink.lossless === true
    // A step that only gave up `open` or the alarm marker still shows everything: nothing to fall back from.
    const trimmed = index > 0 && !lossless
    if (trimmed) {
      if (input.more === undefined || path === undefined || fullSealed === undefined) {
        fallback = { parked: false, reason: 'no-store' }
      } else {
        input.more.store.park({
          deliveryRef: n,
          deviceId: input.more.deviceId,
          ownerUserId: input.more.ownerUserId,
          sealed: fullSealed,
        })
        fallback = { parked: true, path }
      }
    }
    return {
      fallback,
      payload,
      priority: notification.priority <= 2 ? 5 : 10,
      expiration,
      ...(collapseId === undefined ? {} : { collapseId }),
      trimmed,
      step: { name: shrink.name, dropped: shrink.dropped },
      cutMedia: cutMediaOf(
        notification,
        steps
          .slice(1, index + 1)
          .filter((entry) => entry.lossless !== true && entry.keepsMedia !== true).length,
      ),
    }
  }
  throw new PayloadTooLargeError()
}
