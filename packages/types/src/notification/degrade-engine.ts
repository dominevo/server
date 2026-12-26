/**
 * Capability-gated notification degrade engine (Apprise-style).
 *
 * PURE — no I/O. Given a kind's `TargetKind.caps` and a canonical
 * `Notification`, it transcodes the format down, resolves the native level,
 * filters + caps attachments, slices actions, gates scalar features, and
 * splits/truncates the body — producing a `PreparedNotification` the adapter
 * turns into an HTTP request. Attachment url→bytes fetching is expressed as a
 * `needsFetch` directive the adapter executes (the engine never fetches).
 *
 * Lives in `@dominevo/types` because both the system `notifiers` addon and the
 * HA addon need it and addons may not cross-import.
 */
import type { z } from 'zod'
import type {
  AttachmentMediaType,
  DeliveryParamValue,
  NotificationAction,
  NotificationFormat,
  NotificationSchema,
  RenderedAs,
  TargetKindCaps,
  TargetKindLevel,
} from '../capabilities/notification-output.cap.js'
import type { NotificationCategory } from './category.js'
import type { CarriedBlocks } from '../schemas/notification-blocks.js'
import {
  type BlocksTextLimit,
  blocksTextFormat,
  blocksTextStyle,
  writeNotificationBlocks,
} from '../schemas/notification-blocks-text.js'
import { resolveFormat, transcodeBody } from './format-transcode.js'

type Notification = z.infer<typeof NotificationSchema>

/** The resolved native level the adapter maps onto its wire payload. */
export interface ResolvedLevel {
  readonly id: string
  readonly ordinal: number | null
  readonly flags?: {
    readonly critical?: boolean
    readonly silent?: boolean
    readonly noPush?: boolean
  }
  /** e.g. Pushover `emergency` → `['retry','expire']` — adapter injects config defaults. */
  readonly requires?: readonly string[]
}

/** An attachment after filtering, with a fetch directive for the adapter. */
export interface PreparedAttachment {
  readonly mediaType: AttachmentMediaType
  readonly url?: string
  readonly bytes?: Uint8Array
  readonly mime?: string
  readonly name?: string
  /**
   * The hub artifact this media is, when the sender named one instead of bytes or a link. The
   * notifier provider turns it into what the kind's `attachments.mode` takes before the adapter
   * runs: a peer-bytes read for bytes, a minted link for a URL (planning#1404).
   */
  readonly artifactId?: string
  /** The media's size when the sender knew it; absent is unknown, never zero. */
  readonly sizeBytes?: number
  /** `true` when the adapter must fetch `url` into bytes (mode:'bytes', url-only). */
  readonly needsFetch: boolean
}

export type PreparedAction = NotificationAction

export interface PreparedNotification {
  readonly body: string
  /** The body as plain text, when `body` is the blocks of the message written as html. */
  readonly plainBody?: string
  /** The blocks of the message, for a kind that forwards them as data. */
  readonly blocks?: CarriedBlocks
  readonly title?: string
  readonly format: NotificationFormat
  readonly level: ResolvedLevel | null
  readonly attachments: readonly PreparedAttachment[]
  readonly actions: readonly PreparedAction[]
  readonly clickUrl: string | null
  readonly sound: string | null
  readonly ttl: number | null
  readonly tag: string | null
  /** The notification's category, copied through for an adapter that renders it (planning#1042). */
  readonly category?: NotificationCategory
  /**
   * The camera this notification is about, when it names one. Copied through so
   * a sender that drops an image can tag the log with it.
   */
  readonly deviceId?: number
  /**
   * The notifier-declared delivery parameters the rule set for this target
   * (D938), already validated by the dispatcher. An adapter reads the keys it
   * declared; absent when none were set.
   */
  readonly delivery?: Readonly<Record<string, DeliveryParamValue>>
  /** Overflow: `bodyParts[0]` is the truncate view; the full array is the split. */
  readonly bodyParts: readonly string[]
  readonly renderedAs: RenderedAs
}

/** A link the phone opens, not media: a live page, or the live / controls exchange reference. */
function isReferenceType(mediaType: string): boolean {
  return mediaType === 'live' || mediaType === 'live-grant' || mediaType === 'controls-grant'
}

function toResolvedLevel(level: TargetKindLevel): ResolvedLevel {
  return {
    id: level.id,
    ordinal: level.ordinal,
    ...(level.flags ? { flags: level.flags } : {}),
    ...(level.requires ? { requires: level.requires } : {}),
  }
}

function resolveLevel(levels: readonly TargetKindLevel[], n: Notification): ResolvedLevel | null {
  if (levels.length === 0) return null

  // 1. Explicit kind-native level id wins.
  if (n.level !== undefined) {
    const explicit = levels.find((l) => l.id === n.level)
    if (explicit) return toResolvedLevel(explicit)
  }

  // 2. Map the ordinal onto the nearest declared non-null ordinal.
  const withOrdinal = levels.filter((l) => l.ordinal !== null)
  if (withOrdinal.length === 0) {
    // Qualitative-only kind (e.g. Telegram) — fall back to the first level.
    return toResolvedLevel(levels[0]!)
  }
  const priority = n.priority
  const sorted = [...withOrdinal].sort((a, b) => {
    const da = Math.abs((a.ordinal ?? 0) - priority)
    const db = Math.abs((b.ordinal ?? 0) - priority)
    if (da !== db) return da - db
    // Tie-break to the higher (more severe) ordinal.
    return (b.ordinal ?? 0) - (a.ordinal ?? 0)
  })
  return toResolvedLevel(sorted[0]!)
}

/** What only ever continues the character before it: accents, variation selectors, skin tones, the joiner. */
const CONTINUES = /^[\p{M}\p{Emoji_Modifier}\u200d]/u
const REGIONAL_AT_END = /\p{Regional_Indicator}+$/u
const REGIONAL = /^\p{Regional_Indicator}/u
/** Longer than any flag run or joined emoji a message holds: what is read around a cut. */
const AROUND_A_CUT = 64

function splitsSurrogates(text: string, index: number): boolean {
  return (
    /^[\udc00-\udfff]/.test(text.charAt(index)) && /[\ud800-\udbff]$/.test(text.charAt(index - 1))
  )
}

/** Whether cutting before `index` would leave half of what a person sees as one character. */
function splitsCharacter(text: string, index: number): boolean {
  if (splitsSurrogates(text, index)) return true
  const before = text.slice(Math.max(0, index - AROUND_A_CUT), index)
  const after = text.slice(index, index + 2)
  if (CONTINUES.test(after) || before.endsWith('\u200d')) return true
  if (!REGIONAL.test(after)) return false
  // A flag is two letters: the cut is inside one after an odd number of them.
  const letters = REGIONAL_AT_END.exec(before)?.[0].length ?? 0
  return (letters / 2) % 2 === 1
}

/**
 * Where to cut `text` so that at most `maxLen` UTF-16 units come before, on a whole character. No
 * `Intl.Segmenter`: not every engine this package runs on has one. One character longer than the
 * limit is cut inside, never inside a surrogate pair unless the limit is one unit.
 */
function cutIndex(text: string, maxLen: number): number {
  if (text.length <= maxLen) return text.length
  for (let index = maxLen; index > 0; index -= 1) {
    if (!splitsCharacter(text, index)) return index
  }
  return Math.max(1, splitsSurrogates(text, maxLen) ? maxLen - 1 : maxLen)
}

/** `text` within `maxLen`, ending with "…" when something was left out. */
export function cutWithEllipsis(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return `${text.slice(0, cutIndex(text, maxLen - 1)).trimEnd()}…`
}

function splitBody(body: string, maxLen: number): string[] {
  // A non-positive OR absent cap means "no cap". `bodyMaxLen` is a required
  // positive int in the schema, but caps reach this engine through a cap call
  // that skips the Zod parse (the same path that delivered an undefined
  // `format` and threw for a day, 2026-07-30) — and the bare `i += undefined`
  // below silently yields an EMPTY body, i.e. a notification with no text.
  if (!Number.isFinite(maxLen) || maxLen <= 0 || body.length <= maxLen) return [body]
  const parts: string[] = []
  let rest = body
  while (rest.length > 0) {
    const index = cutIndex(rest, maxLen)
    parts.push(rest.slice(0, index))
    rest = rest.slice(index)
  }
  return parts
}

/** Everything a kind sends beside the body: it may stand in the same field, or share its limit. */
export type BesideBody = Omit<
  PreparedNotification,
  'body' | 'plainBody' | 'blocks' | 'format' | 'bodyParts' | 'renderedAs'
>

export interface PrepareOptions {
  /**
   * The room the blocks have, for a kind whose limit covers more than the body (a title line, a
   * caption, a whole push) or counts something else. Absent = `caps.bodyMaxLen` characters.
   */
  readonly blocksLimit?: (beside: BesideBody) => BlocksTextLimit
}

interface PreparedBody extends Pick<PreparedNotification, 'format' | 'bodyParts' | 'plainBody'> {
  readonly truncated: boolean
}

/** The body nobody wrote: the blocks, in the style and within the limit of the kind. */
function saidBody(
  caps: TargetKindCaps,
  { blocks, left, more }: CarriedBlocks,
  limit: BlocksTextLimit,
): PreparedBody {
  const style = blocksTextStyle(caps)
  const format = blocksTextFormat(style)
  const written = writeNotificationBlocks(blocks, {
    ...limit,
    style,
    left,
    more,
  })
  return {
    format,
    bodyParts: [written.text],
    ...(format === 'html'
      ? { plainBody: writeNotificationBlocks(blocks, { ...limit, left, more }).text }
      : {}),
    truncated: written.cut,
  }
}

/** The body somebody wrote, transcoded and split. */
function writtenBody(caps: TargetKindCaps, n: Notification, delivered: boolean): PreparedBody {
  const format = resolveFormat(n.format, caps.format)
  const bodyParts = splitBody(
    delivered ? transcodeBody(n.body, n.format, format) : '',
    caps.bodyMaxLen,
  )
  return { format, bodyParts, truncated: bodyParts.length > 1 }
}

/**
 * Prepare a canonical notification for one kind. Never throws — degradation is
 * always reported in `renderedAs`, never surfaced as an error.
 */
export function prepareNotification(
  caps: TargetKindCaps,
  n: Notification,
  options: PrepareOptions = {},
): PreparedNotification {
  const dropped: string[] = []
  const bodyDelivered = caps.text?.body ?? true
  const said = bodyDelivered && n.blocks?.body === 'said' ? n.blocks : undefined
  if (said === undefined && resolveFormat(n.format, caps.format) !== n.format) {
    dropped.push('format')
  }

  // ── Level ───────────────────────────────────────────────────────
  const level = resolveLevel(caps.levels, n)

  // ── Attachments ─────────────────────────────────────────────────
  const inAttachments = n.attachments ?? []
  const attachments: PreparedAttachment[] = []
  for (const att of inAttachments) {
    if (!caps.attachments.mediaTypes.includes(att.mediaType)) {
      dropped.push(`attachment:${att.mediaType}`)
      continue
    }
    // A url-mode target links attachments by URL — it cannot upload raw bytes.
    // A bytes-only attachment is therefore unsendable there: drop it (and
    // record it) so `attachmentsSent` stays honest.
    if (caps.attachments.mode === 'url' && att.url === undefined && att.artifactId === undefined) {
      dropped.push('attachment:noUrl')
      continue
    }
    const knownBytes = att.bytes?.length ?? att.sizeBytes
    if (
      knownBytes !== undefined &&
      caps.attachments.maxBytes !== undefined &&
      knownBytes > caps.attachments.maxBytes
    ) {
      dropped.push('attachment:maxBytes')
      continue
    }
    // A live page is a link, not a picture: it never takes a slot from the media, and it is never fetched.
    const isLive = isReferenceType(att.mediaType)
    if (
      !isLive &&
      attachments.filter((a) => !isReferenceType(a.mediaType)).length >= caps.attachments.max
    ) {
      dropped.push('attachment:max')
      continue
    }
    const needsFetch =
      !isLive &&
      caps.attachments.mode === 'bytes' &&
      att.bytes === undefined &&
      (att.url !== undefined || att.artifactId !== undefined)
    attachments.push({
      mediaType: att.mediaType,
      ...(att.url !== undefined ? { url: att.url } : {}),
      ...(att.bytes !== undefined ? { bytes: att.bytes } : {}),
      ...(att.artifactId !== undefined ? { artifactId: att.artifactId } : {}),
      ...(att.sizeBytes !== undefined ? { sizeBytes: att.sizeBytes } : {}),
      ...(att.mime !== undefined ? { mime: att.mime } : {}),
      ...(att.name !== undefined ? { name: att.name } : {}),
      needsFetch,
    })
  }

  // ── Actions ─────────────────────────────────────────────────────
  // A mode change of the alarm that asks for the unlock is no button where nobody asks: its plain
  // link would end a siren from a locked phone. Before the slice, so it takes no slot.
  const inActions = (n.actions ?? []).filter(
    (action) =>
      caps.actionUnlock === true || action.unlock === undefined || action.alarm?.do !== 'arm',
  )
  const kept = inActions.slice(0, Math.max(0, caps.actions))
  if (inActions.length > kept.length) dropped.push('actions')
  // The icon is stripped HERE rather than left to each adapter. An adapter
  // that receives a field it cannot render either ignores it silently (and the
  // operator never learns the icon did nothing) or invents a mapping. Dropping
  // it centrally puts `actionIcons` in `renderedAs.dropped`, which is the only
  // way the loss is ever visible.
  const iconsSupported = caps.actionIcons === true
  const droppedAnIcon = !iconsSupported && kept.some((a) => a.icon !== undefined)
  if (droppedAnIcon) dropped.push('actionIcons')
  const withIcons: readonly PreparedAction[] = iconsSupported
    ? kept
    : kept.map(({ icon: _icon, ...rest }) => rest)
  // The OS-unlock variant of a confirm button exists only for a kind that can
  // demand the unlock; everywhere else the button stays the confirm-page link.
  const withUnlock: readonly PreparedAction[] =
    caps.actionUnlock === true ? withIcons : withIcons.map(({ unlock: _unlock, ...rest }) => rest)
  // The alarm marker is for the Dominevo app alone, whose sender forwards the raw actions. An
  // adapter that passes its actions on verbatim would hand a sensor's name to a third party.
  const actions: readonly PreparedAction[] = withUnlock.map(({ alarm: _alarm, ...rest }) => rest)

  // ── Scalar feature gating ───────────────────────────────────────
  let clickUrl: string | null = null
  if (n.clickUrl !== undefined) {
    if (caps.clickUrl) clickUrl = n.clickUrl
    else dropped.push('clickUrl')
  }
  let sound: string | null = null
  if (n.sound !== undefined) {
    if (caps.sound) sound = n.sound
    else dropped.push('sound')
  }
  let ttl: number | null = null
  if (n.ttl !== undefined) {
    if (caps.ttl) ttl = n.ttl
    else dropped.push('ttl')
  }
  // `tag` has no cap flag — passed through (dedup/replace is adapter-side).
  const tag: string | null = n.tag ?? null

  // ── Text fields (#483) ──────────────────────────────────────────
  // A kind that declares it delivers no body (Alexa speaks a title) gets an
  // empty one; a kind that delivers no title gets none. Absent `caps.text` =
  // both, which is every kind declared before the field.
  const titleDelivered = caps.text?.title ?? true
  if (!bodyDelivered && n.body.length > 0) dropped.push('body')
  const title = titleDelivered ? n.title : undefined
  if (!titleDelivered && n.title !== undefined) dropped.push('title')

  // ── Body ────────────────────────────────────────────────────────
  const beside: BesideBody = {
    ...(title !== undefined ? { title } : {}),
    level,
    attachments,
    actions,
    clickUrl,
    sound,
    ttl,
    tag,
    ...(n.category !== undefined ? { category: n.category } : {}),
    ...(n.deviceId !== undefined ? { deviceId: n.deviceId } : {}),
    ...(n.delivery !== undefined ? { delivery: n.delivery } : {}),
  }
  const { format, bodyParts, plainBody, truncated } =
    said === undefined
      ? writtenBody(caps, n, bodyDelivered)
      : saidBody(caps, said, options.blocksLimit?.(beside) ?? { max: caps.bodyMaxLen })

  const renderedAs: RenderedAs = {
    level: level?.id ?? '',
    format,
    attachmentsSent: attachments.length,
    actionsSent: actions.length,
    truncated,
    dropped,
  }

  return {
    body: bodyParts[0] ?? '',
    ...(plainBody !== undefined ? { plainBody } : {}),
    ...(bodyDelivered && n.blocks !== undefined ? { blocks: n.blocks } : {}),
    ...beside,
    format,
    bodyParts,
    renderedAs,
  }
}
