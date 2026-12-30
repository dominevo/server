import { z } from 'zod'
import { PersonNotifierPolicySchema } from '../notification/person-notifier-policy.js'
import { ArtifactIdSchema } from '../artifacts/artifact.js'
import type { ConfigUISchema } from '../interfaces/config-ui.js'
import { HexColorSchema, NotificationGlyphSchema, FaceImageSchema } from '../notification/face.js'
import { NotificationCategorySchema } from '../notification/category.js'
import { NotificationKeepInFrontSchema } from '../notification/keep-in-front.js'
import { StoredOpensOnSchema } from '../notification/opens-on.js'
import { NotificationOpenSchema } from '../notification/open-target.js'
import { CarriedBlocksSchema } from '../schemas/notification-blocks.js'
import { AlarmArmModeSchema } from './alarm-panel.cap.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'

/**
 * notification-output — canonical, capability-gated notification delivery.
 *
 * Apprise-derived model (see
 * `docs/superpowers/specs/2026-07-03-notification-output-notifier-matrix.md`):
 * callers emit ONE canonical `Notification`; each provider declares a
 * per-kind capability descriptor (`TargetKind`), and the pure degrade
 * engine (`@dominevo/types` `prepareNotification`) transcodes / degrades the
 * message to what the kind supports — callers never special-case a service.
 *
 * DESIGN DECISIONS (locked):
 *  - A target is an INSTANCE of this function cap (epic #440, step 6): the
 *    providers serve their targets as `integration-instances` records, one
 *    record kind per target kind, and the admin lists, adds, edits, switches
 *    and deletes them through that cap. This cap keeps what an instance cannot
 *    say: the kind catalogue (`listTargetKinds`: capabilities, delivery
 *    parameters, brand icon), dispatch (`send`, `testTarget`) and the form
 *    helpers (`discoverTargets`, `probeTargetConfig`).
 *  - `listTargetKinds` / `discoverTargets` return arrays → the generated
 *    cap-mount auto-`concatCollection`-fans them across every registered
 *    provider so one catalog is routable. `send` / `testTarget` /
 *    `probeTargetConfig` route to ONE provider by the `addonId` the generated
 *    collection router extracts from the call input.
 *  - `Attachment.bytes` is `Uint8Array`. Transport-safe: superjson (the tRPC
 *    transformer) + UDS MsgPack both round-trip typed arrays — already used by
 *    `storage` / `storage-provider` / `recording` caps over the same path. No
 *    base64 fallback needed.
 *
 * TODO (deferred, closed-set change — separate decision): add
 * `providerKind: 'notify'` so notification providers surface on the unified
 * admin "Integrations" page.
 */

// ── Canonical message (§2 of the matrix) ────────────────────────────

/**
 * Zentik-derived typed-media enum — the superset across every kind. Each
 * adapter picks what it supports and the degrade engine filters the rest.
 *
 * `live` is not media: its `url` is a watch-only live web page that a phone's
 * notification extension would show, never bytes. The schema accepts it and it
 * is NEVER fetched or downloaded (the degrade engine sets no `needsFetch` for
 * it, and it takes no slot from the kind's attachment limit). No notifier kind
 * declares it in `mediaTypes` today, so every kind drops it (reported as
 * `attachment:live`, never counted in `attachmentsSent`: that counts only what
 * a kind delivers). The personal-device push carries it as `LIVE:<https url>`,
 * reached for now only through the admin `personalDeviceApp.sendTestPush`;
 * delivering it from a real notification is a later slice.
 *
 * `live-grant` (planning#971) is the real notification's live view: its `url`
 * is a one-shot EXCHANGE link, not a page. The phone's extension POSTs it and
 * gets a short-lived watch-only token and the page to load. For the degrade
 * engine it behaves exactly as `live` does: never fetched, no attachment slot,
 * dropped as `attachment:live-grant` by every kind that does not declare it.
 *
 * `controls-grant` is the same kind of reference for the camera's linked devices: its `url` is
 * the `controls/<dlv>` exchange path (the opaque delivery reference), valid for the delivery's lifetime and
 * independent of the live view. It degrades exactly as `live-grant` does.
 */
export const AttachmentMediaTypeSchema = z.enum([
  'image',
  'video',
  'gif',
  'audio',
  'icon',
  'live',
  'live-grant',
  'controls-grant',
])
export type AttachmentMediaType = z.infer<typeof AttachmentMediaTypeSchema>

/**
 * A single attachment. At least one of `url` (remote source, most adapters
 * prefer this), `bytes` (inline source; required for Pushover-style
 * bytes-only kinds) or `artifactId` (a body the hub already keeps) MUST be present — the degrade engine expresses a
 * url→bytes fetch as a `needsFetch` directive the adapter executes.
 */
export const AttachmentSchema = z
  .object({
    mediaType: AttachmentMediaTypeSchema,
    url: z.string().optional(),
    bytes: z.instanceof(Uint8Array).optional(),
    mime: z.string().optional(),
    name: z.string().optional(),
    /**
     * The hub artifact (`art_…`) this media is: the notification centre names a body it stored by
     * id and never sends its bytes or a link. A notifier resolves it for ITS channel, by the kind's
     * `attachments.mode` (bytes through `artifacts.openRead` and a peer-bytes ticket, a link through
     * `artifacts.mintLink`); the personal-device push names it as `<TYPE>:artifact:<id>` (planning#1404).
     */
    artifactId: ArtifactIdSchema.optional(),
    /**
     * The size in bytes of the media `url` names, when the sender knew it at delivery time (an app
     * delivery's media on the artifact shelf). Absent means UNKNOWN, never zero: a phone greys out
     * a clip too big to fetch from it without fetching it (planning#1282 P4).
     */
    sizeBytes: z.number().int().nonnegative().optional(),
    /**
     * A picture that stands in for `content` at a destination that draws none (D1277).
     * The personal-device push leaves it out for an app that draws the whole content; everyone
     * else sends it as any attachment.
     */
    undrawn: z.literal(true).optional(),
    /**
     * `artifactId` names a body that is still being made (`artifacts.reserve`, D1334). Only for a
     * phone whose app asks for it again; a sender of any other kind leaves the attachment out.
     */
    pending: z.literal(true).optional(),
  })
  .refine((a) => a.url !== undefined || a.bytes !== undefined || a.artifactId !== undefined, {
    message: 'Attachment requires `url`, `bytes` or `artifactId`',
  })
export type Attachment = z.infer<typeof AttachmentSchema>

export const NotificationFormatSchema = z.enum(['text', 'markdown', 'html'])
export type NotificationFormat = z.infer<typeof NotificationFormatSchema>

/**
 * The CLOSED icon vocabulary an action button may use.
 *
 * A closed set, not a free string, and that is the whole point: an arbitrary
 * icon name is one that ntfy renders, zentik silently drops, and nobody
 * notices — the same class of gap as a zone vocabulary nothing produced
 * ([D35](../../../docs/decisions/adr-0035.md)). Every adapter maps this set or
 * declares `actionIcons: false` and the degrade engine strips the field.
 *
 * Named by INTENT, never by glyph. "check" would tie the vocabulary to one
 * renderer's icon set; "acknowledge" survives an adapter that draws it
 * differently.
 *
 * ── A TOKEN IS NOT A WIRE VALUE ─────────────────────────────────────
 *
 * These names are for US. **No adapter may forward one verbatim.** Each maps
 * the whole set onto its own renderer's vocabulary through a
 * `Record<NotificationActionIcon, string>` — a Record, never a lookup with a
 * fallback, so adding a member here fails every adapter's build until someone
 * decides its glyph, which is the only place that decision can be made
 * honestly.
 *
 * This paragraph is the bug. Zentik declared `actionIcons: true` and passed
 * `disarm` straight through; iOS feeds that string to
 * `UNNotificationActionIcon(systemImageName:)`, `disarm` is not an SF Symbol,
 * and every snooze and alarm button arrived BLANK. A pass-through is not a
 * mapping, and "the field is documented" is not "the value renders".
 *
 * Adding a member is TRAIN-BOUND. The enum lives in the published
 * `@dominevo/server` closure and the cap seam validates against the HUB's copy,
 * so an addon that emits a token the running hub does not know does not lose an
 * icon — its whole `send` fails Zod validation and the notification never
 * arrives. Never emit a new token from an addon before the train carrying it.
 */
export const NotificationActionIconSchema = z.enum([
  'acknowledge',
  'dismiss',
  /** A permanent/indefinite mute. For a TIMED window use `snooze`. */
  'silence',
  /** A timed "not now" — the snooze buttons a notification carries. */
  'snooze',
  'view',
  'play',
  'open',
  'close',
  'lock',
  'unlock',
  /** Armed, mode unspecified. Prefer a specific mode where one is known. */
  'arm',
  'arm-home',
  'arm-away',
  'arm-night',
  'disarm',
  'light',
  'alert',
  /** A camera, or an action scoped to one. */
  'camera',
])
export type NotificationActionIcon = z.infer<typeof NotificationActionIconSchema>

/**
 * The typed push actions (planning#1263): a phone answers them with ONE hub route, resolved
 * from the notification id, so a push carries `{t, v}` instead of a signed URL per button.
 * `OPEN_NOTIFICATION` is client-only and never reaches the hub.
 */
export const PUSH_ACTION_TYPES = [
  'SNOOZE',
  'POSTPONE',
  'DELETE',
  'MARK_AS_READ',
  'OPEN_NOTIFICATION',
] as const
export const PushActionTypeSchema = z.enum(PUSH_ACTION_TYPES)
export type PushActionType = z.infer<typeof PushActionTypeSchema>

/** A typed push action: `v` is minutes for `SNOOZE` / `POSTPONE`, absent otherwise. */
export const TypedPushActionSchema = z.object({
  t: PushActionTypeSchema,
  v: z.number().int().positive().optional(),
})
export type TypedPushAction = z.infer<typeof TypedPushActionSchema>

/** The most UTF-8 bytes a button's `alarm.device` name takes; the producer cuts it on a whole character. */
export const ALARM_ACTION_DEVICE_MAX_BYTES = 64

/** Where an alarm stands: disarmed, or the mode it is in or heading to. */
export const AlarmStandingSchema = z.union([z.literal('disarmed'), AlarmArmModeSchema])
export type AlarmStanding = z.infer<typeof AlarmStandingSchema>

/**
 * What an alarm button does (planning#1550), beside its label: an app that reads it can draw its
 * own alarm controls. It names the button and grants nothing; the authority is still the grant.
 */
export const NotificationAlarmActionSchema = z.object({
  do: z.enum(['arm', 'disarm', 'arm-anyway', 'bypass-input']),
  /** `arm` only: the mode it arms. */
  mode: AlarmArmModeSchema.optional(),
  /**
   * `bypass-input` only: the name of the device that is left out, at most
   * {@link ALARM_ACTION_DEVICE_MAX_BYTES}. Absent = the name is not known, or did not fit the push.
   */
  device: z.string().optional(),
  /** `bypass-input` only: the device left out is the camera itself, not a sensor linked to it. */
  camera: z.literal(true).optional(),
  /**
   * On the first alarm button of a notification only: where the alarm stood when it was sent. The
   * app draws that mode (or, on `disarmed`, Disarm) as current and disabled. It has no button.
   */
  current: AlarmStandingSchema.optional(),
})
export type NotificationAlarmAction = z.infer<typeof NotificationAlarmActionSchema>

/** A single tap-through action button. */
export const NotificationActionSchema = z.object({
  id: z.string(),
  label: z.string(),
  url: z.string().optional(),
  /** Dropped by the degrade engine for a kind with `caps.actionIcons: false`. */
  icon: NotificationActionIconSchema.optional(),
  /**
   * Renders in a warning style where the notifier supports it.
   *
   * A HINT, never a gate. The callback's authority is its token and nothing
   * else — see `notification-center/action-token.ts` for what that does and
   * does not buy.
   */
  destructive: z.boolean().optional(),
  /**
   * How the tap should REACH the url.
   *
   * `navigate` (absent, and every button authored before this field) opens it:
   * the phone leaves the notification and shows whatever the callback returns.
   * That is right for a button whose answer the operator wants to read.
   *
   * `background` fires it as a POST and stays put. It exists for the buttons
   * whose whole point is not to interrupt — "silence this for 30 minutes" is
   * an answer to the notification, and being thrown into a browser tab to
   * confirm it costs more attention than the notification did. A backend that
   * cannot do a background call renders it as an ordinary link (the adapters
   * fall back rather than dropping the button), so this is a preference, never
   * a requirement.
   */
  mode: z.enum(['navigate', 'background']).optional(),
  /**
   * The variant for a notifier that can demand an OS unlock (Face ID / passcode)
   * before a background call runs: a confirm button keeps `url` (the confirm
   * page, `mode: 'navigate'`) for every other kind and carries here a DIRECT
   * run URL, minted without the confirm page. The degrade engine keeps it only
   * for a kind with `caps.actionUnlock`; elsewhere it is dropped, so the button
   * stays the confirm-page link. The URL's authority is still its token (D47).
   */
  unlock: z.object({ url: z.string() }).optional(),
  /**
   * The same button as a typed action. Set next to `url`: a notifier that renders URL buttons
   * ignores it, and the phone push turns it into a compact `{t, v}` entry for an app that
   * answers it through the hub's push-action route (the URL then does not travel).
   */
  typed: TypedPushActionSchema.optional(),
  /**
   * A button with no link: a code the app posts to the hub's action route with its device
   * credential (a choice of a raised notification, planning#1504). Only the app's push reads it;
   * a notifier that renders links has nothing to render for such a button.
   */
  code: z.string().min(1).max(128).optional(),
  /**
   * Set on an alarm button only: what it does. Only the Dominevo app's push carries it; the degrade
   * engine drops it for every notifier, which keeps the label and the icon.
   */
  alarm: NotificationAlarmActionSchema.optional(),
})
export type NotificationAction = z.infer<typeof NotificationActionSchema>

/** A delivery parameter value: what a notifier declared it takes. */
export const DeliveryParamValueSchema = z.union([z.string(), z.number(), z.boolean()])
export type DeliveryParamValue = z.infer<typeof DeliveryParamValueSchema>

/**
 * One extra delivery parameter a notifier KIND declares (D938). A rule that
 * addresses a target of that kind may set it; a kind that declares nothing is
 * never handed one. The admin UI derives its control from this descriptor —
 * no editor knows a service by name.
 *
 * Optional fields are `.optional()`, never `.default()` (a Zod default does not
 * run on the addon cap path).
 */
export const DeliveryParamSchema = z.object({
  key: z.string().min(1),
  label: z.string(),
  /** i18n key of the label, resolved by the declaring addon's namespace. */
  labelKey: z.string().optional(),
  type: z.enum(['enum', 'number', 'boolean', 'string']),
  /** `enum` only: the closed set of accepted values. */
  options: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  /** `number` only. */
  min: z.number().optional(),
  max: z.number().optional(),
  /** What the notifier does when the rule sets nothing; shown as the placeholder. */
  default: DeliveryParamValueSchema.optional(),
})
export type DeliveryParam = z.infer<typeof DeliveryParamSchema>

/**
 * The sender identity a notification asks a push channel to show (planning#1259): a notification
 * group's name, icon and colour, as a sender face. `id` files the push under the
 * group (the phone's thread and sender id). A kind that has no face for a sender ignores it.
 */
export const NotificationFaceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  /** Absent: the face has no icon, and the phone draws the sender's initials. */
  glyph: NotificationGlyphSchema.optional(),
  /** An image drawn in place of the glyph (planning#1281). */
  image: FaceImageSchema.optional(),
  color: HexColorSchema,
})
export type NotificationFace = z.infer<typeof NotificationFaceSchema>

/**
 * The canonical notification. `body` is the only hard field (Apprise model).
 * `priority` is a 5-level ORDINAL (1=lowest … 3=normal(default) … 5=urgent),
 * NOT a fixed severity enum — each kind declares its own `caps.levels` and
 * the adapter maps this ordinal onto its native level. `level?` is an
 * optional kind-native level id (`emergency`, `silent`, …) that overrides
 * `priority` for that one target.
 */
export const NotificationSchema = z.object({
  body: z.string(),
  title: z.string().optional(),
  format: NotificationFormatSchema.default('text'),
  priority: z.number().int().min(1).max(5).default(3),
  level: z.string().optional(),
  attachments: z.array(AttachmentSchema).optional(),
  clickUrl: z.string().optional(),
  /**
   * Where the phone's open button goes (planning#1441): an app and its target, or a URL. Decided by
   * `decideOpenTarget`; `.optional()`, never a default. A kind that does not read it ignores it.
   */
  open: NotificationOpenSchema.optional(),
  actions: z.array(NotificationActionSchema).optional(),
  sound: z.string().optional(),
  ttl: z.number().optional(),
  tag: z.string().optional(),
  /**
   * What KIND of notification this is (planning#1042): set by the source, never picked in a rule.
   * It drives the sender identity, the grouping and the default audience. Absent means `system`.
   */
  category: NotificationCategorySchema.optional(),
  /**
   * For this many minutes the other notifications of the same phone arrive without a sound
   * (planning#1636). Only the hub's own app reads it; every other notifier ignores it.
   */
  keepInFront: NotificationKeepInFrontSchema.optional(),
  /** It tells of a danger (smoke, water, an alarm): never made quiet for another notification. */
  safety: z.boolean().optional(),
  /** The sender face a group puts on what it fans out (planning#1259). */
  face: NotificationFaceSchema.optional(),
  /**
   * The attachments of ONE member of a group, by member target id (planning#1259, #1285): an app
   * member's media is named by delivery id and its live view is a reference for that member's owner.
   * A member with an entry gets EXACTLY that list instead of the group's attachments; one without
   * keeps the group's. The group never forwards the map.
   */
  memberAttachments: z.record(z.string(), z.array(AttachmentSchema)).optional(),
  deviceId: z.number().optional(),
  eventId: z.string().optional(),
  /**
   * The opaque `dlv_` reference of THIS delivery (planning#1404), minted by the notification
   * centre. A phone push uses it as its notification id `n`, so a typed action resolves back to
   * the delivery; no internal delivery id ever leaves the hub.
   */
  deliveryRef: z.string().optional(),
  /**
   * The review exchange of THIS delivery (planning#1499), `review/<dlv>`: the app that reads it
   * draws the detection's boxes and answers them one by one. Set only on an app notification whose
   * target carries the `debugTools` flag; absent everywhere else.
   */
  review: z.string().optional(),
  /**
   * The same path INSTEAD of `review`, never beside it (planning#1650), when the review has no frame
   * or no box and asks about a zone's count. A review with no box and no count has nothing to ask:
   * neither field is set. An app that does not know this one draws no bar.
   */
  reviewCount: z.string().optional(),
  /**
   * What the opened notification shows first (planning#1715). Set only for a notifier with an
   * opened view, the hub's own app, and only when this notification has what it names; absent = its
   * first attachment. A value this version does not know is no choice, never a refused send.
   */
  opensOn: StoredOpensOnSchema,
  /**
   * The content exchange of THIS delivery (planning#1502), `content/<dlv>`: the app that reads it
   * draws the area the notification's addon described, from data frozen when the notification was
   * made. Set only on an app notification whose content the hub accepted and stored.
   */
  content: z.string().optional(),
  /**
   * What the app shows while the notification is CLOSED (banner, lock screen, watch), when it draws
   * its `content`: `title` and `body` say everything, for a destination that draws nothing. Set
   * only when the hub worded the body itself; a body somebody wrote stays the one shown.
   */
  closed: z.object({ title: z.string().optional(), body: z.string() }).optional(),
  /**
   * The body for a member of a group that draws no `content` (planning#1627): what the content
   * draws, in words, under `body`. The group hands each member one of the two and never forwards it.
   */
  undrawnBody: z.string().optional(),
  /**
   * The blocks of the message (planning#1614). When nobody wrote a body (`body: 'said'`), a notifier
   * says them in its own format and within its own limit instead of sending `body`.
   */
  blocks: CarriedBlocksSchema.optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  /**
   * Values for the parameters the target's kind DECLARES in
   * {@link TargetKindSchema} `deliveryParams`. Already validated against the
   * declaration by the sender; a notifier reads only the keys it declared.
   */
  delivery: z.record(z.string(), DeliveryParamValueSchema).optional(),
})

// ── Per-kind capability descriptor (§3 of the matrix) ───────────────

/** One declared native severity/priority level for a kind. */
export const TargetKindLevelSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** Which canonical priority (1..5) this level maps to. `null` = qualitative-only. */
  ordinal: z.number().int().min(1).max(5).nullable(),
  flags: z
    .object({
      critical: z.boolean().optional(),
      silent: z.boolean().optional(),
      noPush: z.boolean().optional(),
    })
    .optional(),
  /** e.g. Pushover `emergency` requires `retry` / `expire`. */
  requires: z.array(z.string()).optional(),
  description: z.string().optional(),
})
export type TargetKindLevel = z.infer<typeof TargetKindLevelSchema>

/** Attachment capabilities for a kind (drives the degrade engine + test panel). */
export const TargetKindAttachmentsCapsSchema = z.object({
  mediaTypes: z.array(AttachmentMediaTypeSchema),
  mode: z.enum(['url', 'bytes', 'both']),
  max: z.number().int().nonnegative(),
  maxBytes: z.number().int().positive().optional(),
})

/**
 * Which TEXT fields a kind delivers (#483). Alexa speaks a title and nothing
 * else; a push service shows both.
 *
 * `.optional()` on the caps block, never defaulted: absent = both, which is
 * what every kind declared before this field meant (D938's rule for a Zod
 * default on the addon cap path).
 */
export const TargetKindTextCapsSchema = z.object({
  title: z.boolean(),
  body: z.boolean(),
})
export type TargetKindTextCaps = z.infer<typeof TargetKindTextCapsSchema>

/**
 * The message fields a rule can author for a target (#483). Derived from a
 * kind's caps by `deliverableFields` — the ONE reading of the declaration, used
 * by the dispatcher (drop), the admin rule editor (show) and the viewer.
 */
export const NotificationFieldSchema = z.enum([
  'title',
  'body',
  'attachments',
  'actions',
  'priority',
  'sound',
  'clickUrl',
])
export type NotificationField = z.infer<typeof NotificationFieldSchema>

/** The full capability block consulted before dispatch. */
export const TargetKindCapsSchema = z.object({
  /** Text fields this kind delivers (#483). Absent = title AND body. */
  text: TargetKindTextCapsSchema.optional(),
  attachments: TargetKindAttachmentsCapsSchema,
  /** Max action buttons (0 = none). */
  actions: z.number().int().nonnegative(),
  /**
   * Whether this kind renders a per-action ICON.
   *
   * `.optional()`, deliberately NOT `.default(false)`: a Zod default does not
   * run on the addon cap path — three production failures in one day taught
   * this repo that once. Absent is read as false by the degrade engine, which
   * is the safe direction: an icon that is not rendered costs nothing, an icon
   * assumed and dropped costs the operator's trust in the field.
   */
  actionIcons: z.boolean().optional(),
  /**
   * Whether this kind can make the phone demand an unlock before a background
   * action runs (Zentik `authenticationRequired`). `.optional()` for the same
   * reason as `actionIcons`; absent reads as false and the confirm button
   * stays a link to the confirm page.
   */
  actionUnlock: z.boolean().optional(),
  /**
   * Whether this kind shows a sender face (`Notification.face`): a group puts its name, icon and
   * colour only on members that declare it (planning#1259). `.optional()`; absent reads as false.
   */
  senderFace: z.boolean().optional(),
  levels: z.array(TargetKindLevelSchema),
  format: z.array(NotificationFormatSchema),
  /**
   * How the kind shows the blocks of a message as text (planning#1614), used only when `format` holds
   * the format it is written in: `html-table` (a mail) and `html` (bold headings, one row a line)
   * need `html`, `markdown` and `whatsapp` (its own bold, and no escape) need `markdown`. Absent =
   * plain text.
   */
  listStyle: z.enum(['html-table', 'html', 'markdown', 'whatsapp']).optional(),
  clickUrl: z.boolean(),
  sound: z.boolean(),
  ttl: z.boolean(),
  bodyMaxLen: z.number().int().positive(),
})
export type TargetKindCaps = z.infer<typeof TargetKindCapsSchema>

/**
 * `configSchema` is a `ConfigUISchema` tree passed through to the admin
 * FormBuilder. Stored as `z.unknown()` at the cap seam (mirrors
 * `device-provider.getChildCreationSchema` `CreationSchemaOutputSchema`) —
 * the union is large and not meant for runtime validation here; the exported
 * `TargetKind` type re-tightens `configSchema` to `ConfigUISchema`.
 */
const ConfigSchemaPassthrough = z.unknown()

export const TargetKindSchema = z.object({
  kind: z.string(),
  label: z.string(),
  icon: z.string(),
  /** Stamped by each provider so the concat-fanned catalog stays routable. */
  addonId: z.string(),
  /**
   * URL of the kind's bundled BRAND icon, served by the providing addon over
   * its own `addon-routes` surface (`/addon/<addonId>/icons/<kind>`). Absent
   * when the addon bundles no icon for that kind — the client then falls back
   * to a neutral glyph rather than rendering the raw `icon` NAME as text.
   *
   * Root-relative on purpose: it resolves against whatever origin serves a web
   * client, and a native client joins it onto its own hub base.
   *
   * DECLARED here deliberately. It used to travel as an undeclared passthrough
   * field that survived only because the runtime cap-router forwards provider
   * output verbatim — so every consumer had to re-declare it by hand to stop
   * its own Zod parse from stripping it, and the whole arrangement would have
   * broken silently the moment output validation was tightened anywhere.
   */
  iconUrl: z.string().optional(),
  /**
   * Media type of {@link iconUrl} (`image/svg+xml`, `image/png`, …).
   *
   * The server knows this and therefore says it, because the client cannot
   * safely guess: a React-Native client renders SVG and raster through two
   * DIFFERENT components (`react-native-svg` vs `expo-image` — expo-image does
   * not decode SVG on iOS/Android), so without this it silently fell back to a
   * placeholder glyph for every vector icon while the web build looked fine.
   *
   * Absent when {@link iconUrl} is absent, or for a legacy provider that has
   * not been updated — a client that cannot determine the type should prefer
   * its raster path, which is the safe default for an unknown image.
   */
  iconMediaType: z.string().optional(),
  configSchema: ConfigSchemaPassthrough,
  /**
   * The config keys that decide WHERE this kind's secrets are sent (server,
   * base URL, instance, chat, recipient). A save that changes any of them
   * while leaving a secret redacted is refused by the provider (D634), so an
   * editor uses this to ask for the secret on exactly those edits instead of
   * on every edit.
   *
   * Optional: absent from a provider that holds no secret (the Home Assistant
   * kinds) and from a provider older than this field — an editor that finds
   * it absent must assume ANY edit may need the secret.
   */
  destinationKeys: z.array(z.string()).optional(),
  /** What a person who is not an administrator may do with this kind. Absent: name and switch only. */
  person: PersonNotifierPolicySchema.optional(),
  supportsDiscovery: z.boolean(),
  /**
   * Extra delivery parameters a rule may set for a target of this kind (D938).
   * Absent = none; the rule editor then offers nothing.
   */
  deliveryParams: z.array(DeliveryParamSchema).optional(),
  caps: TargetKindCapsSchema,
})
/** A kind descriptor with `configSchema` tightened to `ConfigUISchema`. */
export type TargetKind = Omit<z.infer<typeof TargetKindSchema>, 'configSchema'> & {
  readonly configSchema: ConfigUISchema
}

/**
 * A target as a provider's own code sees it (the notification-center bridge, the
 * send path): the flat record body split into the name, the switch and the
 * kind's fields. `config` holds secrets; a reader that serves it to a client
 * REDACTS secret fields (a presence marker only) — never round-trip a stored
 * secret to the UI.
 */
export const TargetSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  addonId: z.string(),
  enabled: z.boolean(),
  config: z.record(z.string(), z.unknown()),
})
export type Target = z.infer<typeof TargetSchema>

/** A discovery-surfaced candidate (config is partial + non-secret). */
export const DiscoveredTargetSchema = z.object({
  kind: z.string(),
  suggestedName: z.string(),
  config: z.record(z.string(), z.unknown()),
})
export type DiscoveredTarget = z.infer<typeof DiscoveredTargetSchema>

/** The degrade engine's report — what was resolved / dropped / degraded. */
export const RenderedAsSchema = z.object({
  level: z.string(),
  format: NotificationFormatSchema,
  attachmentsSent: z.number().int().nonnegative(),
  actionsSent: z.number().int().nonnegative(),
  truncated: z.boolean(),
  dropped: z.array(z.string()),
})
export type RenderedAs = z.infer<typeof RenderedAsSchema>

/** Why a notifier-group member got nothing: logged per member (D391) and shown by the test panel. */
export const GroupSkipReasonSchema = z.enum([
  'member-disabled',
  'below-min-priority',
  'schedule-inactive',
  'alarm-state',
  'alarm-unreadable',
  'throttled',
  'already-delivered',
  'nested-group',
  'unknown-target',
  'target-disabled',
  /** A fallback member whose primary members were delivered in this send. */
  'escalation-not-needed',
  /** A recipient who muted the scope (a group, a category): skipped for that phone only. */
  'recipient-muted',
  /** A member of a personal group that is no longer the group owner's own target: checked again at every delivery. */
  'member-not-owned',
  /** The member's person may not see what the notification is about (`notification-audience`). */
  'subject-not-allowed',
  /**
   * The member's person stopped the notifications of the camera for themselves (planning#1504). It
   * counts as settled: no fallback is sent in its place and no retry is owed.
   */
  'stopped',
])
export type GroupSkipReason = z.infer<typeof GroupSkipReasonSchema>

/** What happened to one member of one group send: `reason` is set when skipped, `error` when failed, `pending` when it outlived its bound. */
export const GroupMemberOutcomeSchema = z.discriminatedUnion('status', [
  z.object({ targetId: z.string(), status: z.literal('sent') }),
  z.object({
    targetId: z.string(),
    status: z.literal('skipped'),
    reason: GroupSkipReasonSchema,
  }),
  z.object({
    targetId: z.string(),
    status: z.literal('failed'),
    error: z.string(),
    /**
     * The push certainly never left the hub (no name, refused, unreachable): a resend cannot
     * duplicate it. Absent = unknown, and an unknown failure is never sent again.
     */
    neverLeft: z.literal(true).optional(),
  }),
  /**
   * The member was still running at the group's per-member bound: its outcome is unknown, not a
   * failure (the group answers its caller in time; the late outcome is logged when it arrives).
   */
  z.object({ targetId: z.string(), status: z.literal('pending') }),
])
export type GroupMemberOutcome = z.infer<typeof GroupMemberOutcomeSchema>

export const SendResultSchema = z.object({
  success: z.boolean(),
  error: z.string().optional(),
  /** With `success: false`: the send certainly never left, so sending it again cannot duplicate it. */
  neverLeft: z.literal(true).optional(),
  renderedAs: RenderedAsSchema.optional(),
  /** One entry per member of a notifier group; absent for any other provider. */
  members: z.array(GroupMemberOutcomeSchema).optional(),
  /**
   * Set with `success: true` when the kind ACCEPTED the notification and deliberately did not send
   * it (a recipient who muted the scope). A group records the member as skipped with this reason.
   */
  skipped: GroupSkipReasonSchema.optional(),
})
export type SendResult = z.infer<typeof SendResultSchema>

/** Same shape as SendResult — kept as a distinct name for the test panel. */
export const TestResultSchema = SendResultSchema
export type TestResult = SendResult

/**
 * Pre-save credential probe against a partial (unsaved) target config.
 * `resolvedUrl` never includes secrets (token stripped from path).
 */
export const ProbeTargetConfigResultSchema = z.object({
  ok: z.boolean(),
  resolvedUrl: z.string(),
  httpStatus: z.number().int().optional(),
  stateInstance: z.string().optional(),
  error: z.string().optional(),
})
export type ProbeTargetConfigResult = z.infer<typeof ProbeTargetConfigResultSchema>

// ── Capability definition ───────────────────────────────────────────

export const notificationOutputCapability = {
  name: 'notification-output',
  scope: 'system',
  mode: 'collection',
  methods: {
    // ── Tiers (D634) ────────────────────────────────────────────────
    // Everything that reads, redirects, fires or mutates a TARGET is
    // `auth: 'admin'`. Every non-admin role carries `category:system`, so a
    // `protected` method here was reachable by a viewer (every user's
    // targets, hosts and owners) and an operator (point any target, another
    // user's included, at a host of their choosing and `testTarget` the stored
    // secret there). Non-admins manage THEIR OWN targets through the
    // owner-checked `nc.*` bridge on the notifiers addon. Addons are not
    // affected: an addon's `ctx.api` cap call is resolved to the provider
    // directly and never enters the tRPC router — the tier gates sessions
    // and tokens, never addons.
    // Only the kind catalog stays open: descriptors carry no secret.
    //
    // Catalog + discovery (array output → auto concat fan-out across addons).
    // The targets themselves are instances of this cap (`integration-instances`).
    /** List the kinds of notification target this provider can deliver to. */
    listTargetKinds: method(z.object({}), z.array(TargetKindSchema)),
    // `config` is a partial, unsaved connection the operator has typed but not
    // yet persisted — so credential-gated discovery (gotify/zentik/telegram/…)
    // can authenticate against the endpoint the user is about to add. Admin:
    // it makes the hub dial a caller-chosen host.
    /** Discover the targets (chats, devices, channels) available for a kind with the given config. */
    discoverTargets: method(
      z.object({
        kind: z.string(),
        config: z.record(z.string(), z.unknown()).optional(),
        /**
         * When editing / duplicating, the blank password field never round-trips
         * the stored token. Pass the source target id so the provider can restore
         * secrets server-side before dialling.
         */
        targetId: z.string().optional(),
      }),
      z.array(DiscoveredTargetSchema),
      { auth: 'admin' },
    ),
    // Pre-save credential check against an unsaved config (e.g. Green API
    // getStateInstance). Routed to ONE provider by addonId — same as `discoverTargets`.
    /** Check that a target configuration works before saving it. */
    probeTargetConfig: method(
      z.object({
        kind: z.string(),
        config: z.record(z.string(), z.unknown()),
        /** See `discoverTargets.targetId` — restore stored secrets for a blank password. */
        targetId: z.string().optional(),
      }),
      ProbeTargetConfigResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    // Dispatch — routed to ONE provider by addonId in the call input.
    /** Deliver a notification to one target. */
    // A `timeoutMs` added here must stay above the notifier group's member bound (core-notifier).
    send: method(
      z.object({ targetId: z.string(), notification: NotificationSchema }),
      SendResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
    /** Send a test notification to one target and report the outcome. */
    testTarget: method(
      z.object({ targetId: z.string(), sample: NotificationSchema.optional() }),
      TestResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),
  },
  vocabulary: {
    notOperatorFacing: 'notification delivery — reached through notifier devices and rules',
  },
} as const satisfies CapabilityDefinition

export type INotificationOutputProvider = InferProvider<typeof notificationOutputCapability>
