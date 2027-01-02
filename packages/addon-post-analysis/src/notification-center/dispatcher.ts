/**
 * NcDispatcher — turns a durable outbox entry into ONE canonical
 * `notification-output.send` RPC.
 *
 * Deps are injected tRPC-shaped closures (the wiring in
 * pipeline-analytics binds them to `ctx.api` / the media store), so the
 * dispatcher is unit-testable with fakes and stays extractable.
 *
 * Responsibilities:
 *  - resolve the outbox entry's `targetId` against the live
 *    `notification-output` target catalog (TTL-cached; the send call is
 *    routed to the owning provider by the target's `addonId`);
 *  - resolve the media attachment per the rule's policy from the media
 *    store BY OWNER at SEND time — D-3 "best media AVAILABLE at the
 *    moment": the drain runs after the persist moment, so late-landing
 *    crops are picked up without ever delaying delivery;
 *  - render the `{{var}}` template (title/body) over the frozen subject;
 *  - map recognized per-target passthrough params onto canonical
 *    Notification fields (level/sound/clickUrl/ttl) — everything else is
 *    the degrade engine's job.
 *
 * Failure semantics: an UNKNOWN target (no longer in the catalog) ⇒ PERMANENT
 * failure (the outbox dead-letters the row — genuine misconfig); a globally
 * DISABLED target (operator kill-switch) ⇒ benign skip (no send, no dead row);
 * transport/backend errors ⇒ transient (retried with backoff).
 */

import {
  NOTIFICATION_META_BARRED_MEMBERS,
  NOTIFICATION_META_STOPPED_MEMBERS,
  NOTIFICATION_META_RETRY_MEMBERS,
  type SendResult,
  type DeliveryParam,
  type DeliveryParamValue,
  eventKindLabel,
  commandLabelOfId,
  type IScopedLogger,
  type MediaFileBytes,
  NC_CLIP_POST_ROLL_DEFAULT_SEC,
  NC_CLIP_PRE_ROLL_DEFAULT_SEC,
  type NcHistoryAttachment,
  type NcLiveOmittedReason,
  NOTIFIER_GROUP_KIND,
  type CarriedBlocks,
  closedNotificationText,
  type ClosedNotificationText,
  type NotificationAction,
  type NotificationCategory,
  type NotificationFace,
  type NotificationField,
  resolveDeliveryParams,
  type TargetLateMedia,
  type ViewerLinkBase,
  vocabTextFor,
  decideOpenTarget,
  type NotificationOpen,
  type NotificationOpensOn,
  type NotificationKeepInFront,
} from '@dominevo/types'
import { frameworkCatalogLookup } from '@dominevo/types/node'
import { attachmentRecords, type NcShippedFile } from './attachment-records.js'
import { audienceAtSend } from './audience/audience-at-send.js'
import { endedByStops, stopAtSend, withStoppedMembers } from './my-device-stop-at-send.js'
import { type NcSnoozeAsk, snoozeAtSend } from './snooze-at-send.js'
import { spokenDevicesOf } from './silenced-devices.js'
import type { NcMyDeviceStopRules, NcStopRecipients } from './my-device-stop-verdict.js'
import { judgeAudience, type NcAudienceGate } from './audience/audience-gate.js'
import { collectMediaReaders } from './media-readers.js'
import { deliveredEverywhere } from './replace-cover.js'
import { type DebugStillPlace, debugStillPlace, isUndrawn, placeDebugStill } from './debug-still.js'
import { deliverableNotification } from './deliverable-fields.js'
import { DRAIN_ETA_AT_PARAM, localizedDrainEstimate } from './drain-estimate.js'
import { KEYED_LABEL_RESERVED_PARAMS } from './keyed-label-params.js'
import { nameMediaByDelivery } from './app-delivery.js'
import { freezeReviewSet, type NcReviewSetPort, type NcReviewSource } from './review-freeze.js'
import {
  REVIEW_SET_BOX_TOLERANCE_MS,
  type ReviewSetRow,
  type ReviewZoneInput,
} from './review-set.js'
import { cappedAppEntries } from './app-entry-cap.js'
import { confirmPictureOf } from './confirm-picture.js'
import { liveCamerasOf } from './live-cameras.js'
import {
  footageMemberLists,
  type NcArtifactReservation,
  type NcFootageFiles,
  type NcFootageJob,
  NcFootageJobs,
  type NcFootageSplit,
  NO_FOOTAGE_FILES,
  pendingGif,
  splitByFootage,
  withFootage,
} from './footage-apart.js'
import { type NcMemberLists, joinedMemberLists, memberListOf } from './member-attachments.js'
import { controlsPathOf, livePathOf } from './live-exchange-plane.js'
import { bringsLiveToOpen, opensOnField } from './opens-on-field.js'
import { reviewFieldOf } from './review-plane.js'
import { bodyOverContent, systemBodyKey, systemTitleKey } from './body-over-content.js'
import { freezeNotificationContent, type NcContentSetPort } from './content-freeze.js'
import { WithinMsTimeout, withinMs } from './within-ms.js'
import { contentPathOf } from './content-plane.js'
import { deliveryKindOf, type NcDeliveryIndex } from './delivery-index.js'
import { localizedRowParams } from './localized-text-params.js'
import { updateListParam } from './update-list.js'
import { isStateSummaryData } from './state-summary/state-summary-delivery.js'

// The gate's OWN input shape, defined where the gate is. Two copies of a shape
// that must agree is the defect this repo keeps paying for; re-exported here so
// a wiring importing the dispatcher does not have to know which file it is in.
export type { NcConfirmGateInput } from './confirm-gate.js'

import { ALERT_OPEN_BUTTON_ID } from './alert-action-buttons.js'
import {
  durationText,
  NC_EMPTY_CYCLE_VARS,
  NC_UNKNOWN_CYCLE_FACTS,
  type NcApplianceCycleFacts,
  type NcResolveApplianceCycleFacts,
  ncApplianceCycleVars,
  ruleCycleFloorReason,
} from './appliance-cycle.js'
import {
  artifactKindForMediaType,
  type NcArtifactMaking,
  type NcArtifactPublishMeta,
} from './artifact-index.js'
import {
  type NcAlarmCameraPictures,
  type NcAlarmCameraTile,
  alarmPicturesPerCamera,
} from './alarm/alarm-camera-tiles.js'
import { withNotAnswering } from './alarm/alarm-not-answering-text.js'
import {
  CAMERA_PICTURES_DEFAULTS,
  type CameraPicturesSettings,
} from './camera-pictures-settings.js'
import { ncClockText } from './clock-text.js'
import {
  confirmQuestion,
  NC_CONFIRM_FALLBACK_TIMEOUT_MS,
  type NcConfirmGateInput,
} from './confirm-gate.js'
import { contentMetadataOf } from './content-metadata.js'
import { defaultTapUrl } from './default-tap-url.js'
import {
  deviceDisplayLabel,
  frozenDeviceLabel,
  genericDeviceName,
  isCameraIdentity,
  type NcDeviceIdentity,
  resolveDeviceDisplayName,
} from './device-directory.js'
import {
  type NcRenderDeviceTemplates,
  renderAuthoredDeviceTemplates,
} from './device-template-pass.js'
import { footageSourceFor } from './footage-source.js'
import {
  groupedTileEntry,
  groupedTileMembers,
  type NcGroupedMosaicResult,
  type NcGroupedTileMiss,
  type NcGroupedTileSet,
  type NcGroupedTileStill,
} from './grouped/grouped-mosaic.js'
import {
  type NcGroupView,
  type NcOutboxGroupMemberV2,
  readOutboxGroup,
} from './grouped/grouped-payload.js'
import { ncGroupSubjectText } from './grouped/grouped-text.js'
import { lockOpenedTitleKey, openedByText } from './lock-opener.js'
import { lockPrincipalVars } from './lock-principal-vars.js'
import {
  describeUnreached,
  memberRetryOf,
  settledRetry,
  stillWaiting,
  toldIn,
  waitingRetryOf,
} from './member-retry.js'
import {
  anchorFellBack,
  mediaAnchor,
  type NcMediaAnchor,
  selfDatingKindOf,
} from './media-anchor.js'
import { occupancyHeadline, occupancyText, saysPlace } from './occupancy-content.js'
import {
  type OccupancyBoxes,
  occupancyBoxesAt,
  type OccupancyDebugRow,
  occupancyDebugRows,
  occupancyDebugText,
} from './occupancy-debug.js'
import { OCCUPANCY_BODY_KEY, occupancyFacts, withOccupancyDrawing } from './occupancy-drawing.js'
import {
  type NcImageFallbackReason,
  type NcImageSource,
  NcNotificationImageStage,
  type NcRenderedImage,
  type NcTrackAtInstant,
  parcelFrameInBound,
  parcelFrameOffsetMs,
  payloadImageMode,
  primaryImageCamera,
} from './notification-image.js'
import { nextUnstoredMediaId } from './unstored-media-id.js'
import {
  NC_CLIP_FRAME_AFTER_MS,
  NcClipFrameCuts,
  type NcClipFrameMissReason,
  type NcClipFrameOutcome,
} from './clip-frame-still.js'
import {
  isRaiseRow,
  raiseOf,
  raisedOpenInput,
  type NcOutboxRaise,
  type NcRaisedMediaState,
  type NcRaiseSuppressed,
  type NcRaiseSuppressedMark,
} from './raise/raise-row.js'
import { raisedChoiceActions } from './raise/raise-choices.js'
import type { RaisedFaceSubject } from './raise/raised-face.js'
import type {
  NcConfirmTileCounts,
  NcDeliverResult,
  NcOutboxConfirmPolicy,
  NcOutboxConfirmVerdict,
  NcOutboxEntry,
  NcOutboxOccupancySubject,
  NcOutboxPayload,
  NcSentRecord,
} from './outbox.js'
import { eventMediaScopeOf, type NcEventMediaScope } from './outbox-key.js'
import type {
  NcRecordedClipRefusal,
  NcRecordedClipRequest,
  NcRecordedClipResult,
} from './recorded-clip.js'
import {
  NC_RECORDED_CUT_JOIN_GRACE_MS,
  NC_RECORDER_BUSY_MS,
  NcRecordedCutMemo,
  type NcSharedCut,
  recordedCutKey,
} from './recorded-cut-memo.js'
import type { NcRecordedGifRequest, NcRecordedGifResult } from './recorded-gif.js'
import {
  type NcRecipientPictures,
  type NcRecipientPicturesHost,
  type NcSinglePictureMembers,
  recipientPictures,
} from './recipient-pictures.js'
import type { NcAttachmentRoom } from './recipient-room.js'
import { deprecatedPlaceholders, renderTemplate, templatePlaceholders } from './render-template.js'
import { NC_RULE_AI_TRACK_FRAMES, pickTrackNarrationFrames, ruleAiWordCap } from './rule-ai.js'
import type {
  NcRuleAiFrame,
  NcRuleAiInput,
  NcRuleAiOutcome,
  NcRuleAiStats,
} from './rule-ai-analyst.js'
import {
  cleanSourcePreference,
  isAnnotatedSceneKind,
  type NcRuleFireRef,
  type NcSensorDwellFact,
  type NcSystemEventSubject,
} from './rule-engine.js'
import { localizedSensorState, sensorStateToken } from './sensor-state-label.js'
import {
  type MosaicRenderRequest,
  type MosaicRenderResult,
  renderMosaic,
} from './summary/mosaic-renderer.js'
import { type NcLanguage, NcTextCatalog } from './text-catalog.js'
import {
  ncDetectionSummary,
  ncEventHeadline,
  ncInZonesText,
  ncOccupancyOp,
  ncSentenceCaseBody,
  ncSubjectText,
  ncTitleNoun,
  ncTitlePlace,
} from './text-compose.js'
import {
  type NcSubjectTrailPoint,
  selectTriggerZoneCandidates,
  TRAIL_MATCH_MAX_MS,
} from './trigger-zone-still.js'
import { isSafetyRow } from './safety-notification.js'
import { isAlarmIntrusionRow } from './snooze-exempt.js'

/**
 * Re-exported so every existing importer keeps its import path. The function
 * itself now lives in `render-template.ts` — see that module for why.
 */
export { renderTemplate } from './render-template.js'

/**
 * ONE cut of the event, in every container the rule asked for.
 *
 * It is one request and not two on purpose. When the gif and the mp4 were
 * rendered independently they came from different sources and covered different
 * windows — the operator received a gif that wrapped the event and a video that
 * started seven seconds after it. Asking once is what makes "the two
 * attachments show the same thing" a property of the call rather than something
 * two call sites have to keep agreeing about.
 */
export interface NcEventMediaRequest {
  readonly deviceId: number
  readonly aroundMs: number
  /** Attach the video. */
  readonly wantMp4: boolean
  /** Attach the gif — DERIVED from the same cut, never rendered separately. */
  readonly wantGif: boolean
  /** Attach the event's audio, cut from the same window (planning#1172). */
  readonly wantAudio?: boolean
  readonly preRollSec: number
  readonly postRollSec: number
  /** Absent = the cheapest assigned profile (the rule's default). */
  readonly profile?: string
  /** Playback rate from the rule's media policy. Absent = the broker's 2x. */
  readonly speed?: number
}

/** What one cut produced. Either may be null — a notification that lost its
 *  footage is still a notification. */
export interface NcEventMedia {
  readonly mp4: Uint8Array | null
  readonly gif: Uint8Array | null
  /** `audio/mp4`; null when not asked or not produced. */
  readonly audio?: Uint8Array | null
  /** Why audio was asked for and is absent. */
  readonly audioOmitted?: string | null
}

/** A target holder the last catalog read could not read: its targets are unknown, not deleted. */
export interface NcUnreadableHolder {
  readonly addonId: string
  readonly error: string
}

/** The slice of a `notification-output` Target the dispatcher needs. */
export interface NcTargetRef {
  readonly id: string
  readonly addonId: string
  readonly name: string
  readonly kind: string
  readonly enabled: boolean
  /** Personal-target owner (`config.ownerUserId`), for rule→user fan-out. */
  readonly ownerUserId?: string
  /**
   * The KIND's declared body budget (`TargetKindCaps.bodyMaxLen`) — the same
   * number the degrade engine truncates the finished body on.
   *
   * Carried here so the AI narration's default WORD CAP can come from the
   * delivery target rather than from a hand-written list of service names that
   * would be free to disagree with it (see `ruleAiWordCap`). Absent = the kind
   * catalog did not answer, which is UNKNOWN and falls back to a push-shaped
   * default — never to "no cap".
   */
  readonly bodyMaxLen?: number
  /** The KIND's declared button budget (`TargetKindCaps.actions`). Absent = unknown. */
  readonly maxActions?: number
  /**
   * The delivery parameters the KIND declares (`TargetKind.deliveryParams`, D938).
   * Absent = none: the rule's params are never forwarded to this target as
   * `delivery`.
   */
  readonly deliveryParams?: readonly DeliveryParam[]
  /**
   * How many deliveries to this target may be in flight at once (the target instance's
   * `maxConcurrent` value). Absent = unlimited: most notifiers limit themselves.
   */
  readonly maxConcurrent?: number
  /**
   * The message fields the KIND delivers (#483, `deliverableFields`). Absent =
   * the kind catalog did not answer: UNKNOWN, so nothing is dropped.
   */
  readonly fields?: readonly NotificationField[]
  /** The KIND declares the `live-grant` attachment (`caps.attachments.mediaTypes`). Absent = no. */
  readonly liveGrant?: boolean
  /** The KIND declares the `controls-grant` attachment (the linked devices). Absent = no. */
  readonly controlsGrant?: boolean
  /**
   * A tap here never asks for the phone's unlock: the KIND answered without `actionUnlock` and is
   * not the Dominevo app; a group, when that holds for every member. Absent = it asks, or unknown.
   */
  readonly discardsUnlock?: boolean
  /**
   * How much one notification to the KIND carries (`caps.attachments`), when it takes pictures.
   * Absent = it takes none, or unknown; never set on a group, whose members are judged one by one.
   */
  readonly attachmentRoom?: NcAttachmentRoom
  /**
   * A group's members, by target id (`group` kind only). A live view through a group is minted
   * per member, for that member's owner (planning#1259); absent = not a group.
   */
  readonly memberIds?: readonly string[]
  /** A member of the group is sent to only when others were not reached: the group is never split. */
  readonly hasFallbackMembers?: true
  /** The priority under which the group sends nothing to a member; infinite for one switched off in it. */
  readonly memberFloors?: ReadonlyMap<string, number>
  /** What the phone does with footage still being made; absent = the message waits for it (D1334). */
  readonly lateMedia?: TargetLateMedia
  /** Set only by the audience check of one send: the members whose person may not see the subject. */
  readonly barredMemberIds?: readonly string[]
  /** The members of a group left out of THIS send: their people stopped its cameras (planning#1504). */
  readonly stoppedMemberIds?: readonly string[]
}

/**
 * A finished notification, plus what the AI pass needs to add a sentence to it
 * WITHOUT re-resolving anything.
 *
 * `withAiText` exists because the sentence can only be produced after the
 * picture has been resolved and shown to a model, while the body is composed
 * from the catalog and the rule's template long before that. The alternative —
 * a second body-composition path that only the AI uses — is two recipes for one
 * sentence, and this file has enough of those.
 */
/** What a delivery's live-view step returns: its own attachments, a group's per member, or why none. */
interface LiveGrantResult {
  readonly attachments: readonly NcNotificationAttachment[]
  readonly memberAttachments?: Readonly<Record<string, readonly NcNotificationAttachment[]>>
  readonly omitted?: NcLiveOmittedReason
}

export interface NcBuiltNotification {
  readonly notification: NcNotificationInput
  readonly artifactIds: readonly string[]
  /** Every file shipped, by kind, including one the hub could not store (planning#1289). */
  readonly attachmentRecords: readonly NcHistoryAttachment[]
  /** The stored picture a clip or GIF of this row names as its poster. */
  readonly posterArtifactId?: string
  /** Resolved once, here, and reused by the prompt so the model and the
   *  recipient are told the camera is called the same thing. */
  readonly deviceName: string
  /** Where an occupancy change is: the zone or the camera. Absent on any other row. */
  readonly occupancyPlace?: string
  /**
   * A grouped row's tiles (D692 §6.2 item 9), resolved ONCE here and shared: the mosaic was
   * composed from exactly these stills, and the confirm gate and the AI analyst judge exactly
   * these — never the composite, never a second read. `null` on every other row.
   */
  readonly grouped: NcGroupedTileSet | null
  /** How many linked cameras have a picture of their own here (D1321); 0 on every other row. */
  readonly cameraPictures: number
  /** The rule asked for a live view and this delivery went without it: why (planning#971). */
  readonly liveOmitted?: NcLiveOmittedReason
  /** The clean frame of a `debugTools` row's picture, for the review set frozen at send (planning#1499). */
  readonly reviewSource?: NcReviewSource
  /** When the frame of the row's picture was taken; absent on a mosaic, footage alone, or no picture. */
  readonly stillTakenAt?: number
  /** The debug still to place on the finished notification; absent = none asked, or none rendered. */
  readonly debugStill?: NcNotificationAttachment
  /** The SAME notification with the model's sentence placed in its body. `''`
   *  reproduces the body byte-for-byte. */
  readonly withAiText: (aiText: string) => NcNotificationInput
}

/** The worded part of a row: what {@link NcDispatcher.rowTexts} resolves before any media or button. */
interface NcRowTexts {
  readonly entry: NcOutboxEntry
  readonly subject: NcOutboxEntry['payload']['subject']
  readonly systemEvent: NcOutboxEntry['payload']['subject']['systemEvent']
  readonly deviceName: string
  readonly occupancyPlace: string
  readonly title: string
  readonly body: string
  readonly renderBody: (aiText: string) => string
}

/**
 * Where the model's sentence goes.
 *
 * Three cases, and the third is the one that would otherwise be reported as a
 * bug:
 *
 *  - no sentence → the body exactly as it was before this feature existed.
 *  - a template that NAMES `{{ai}}` → left exactly as written; the operator
 *    placed it deliberately.
 *  - anything else → APPENDED on its own line, BELOW the detection line.
 *
 * Below, and not above as the digest does it, and the difference is what gets
 * truncated. A digest's counts are the part you check afterwards, so its
 * sentence leads. A detection body's first line is the fact ("Persona su
 * Front door") and a lock screen cuts from the end — putting a paragraph in front
 * of it would push the fact off the screen on exactly the notifications that
 * matter most.
 */
function composeRuleAiBody(input: NcRuleAiBodyInput): string {
  if (input.aiText.length === 0) return input.body
  if (input.templateNamesAi) return input.body
  return input.body.length === 0 ? input.aiText : `${input.body}\n${input.aiText}`
}

export interface NcRuleAiBodyInput {
  readonly aiText: string
  readonly body: string
  readonly templateNamesAi: boolean
}

/** One person's own app, reached directly and not through a group. */
function isOwnApp(target: NcTargetRef): boolean {
  return (
    target.liveGrant === true && target.ownerUserId !== undefined && target.memberIds === undefined
  )
}

type FrontFields = Pick<NcNotificationInput, 'keepInFront' | 'safety'>

function frontFields(entry: NcOutboxEntry): FrontFields {
  const { keepInFront } = entry.payload
  return {
    ...(keepInFront !== undefined ? { keepInFront } : {}),
    ...(isSafetyRow(entry) ? { safety: true } : {}),
  }
}

/** Canonical notification input handed to `notification-output.send`. */
export interface NcNotificationInput {
  readonly body: string
  readonly title?: string
  readonly priority?: number
  readonly level?: string
  readonly sound?: string
  readonly clickUrl?: string
  /** Where the phone's open button goes, beside the tap (planning#1441); decided by `decideOpenTarget`. */
  readonly open?: NotificationOpen
  readonly ttl?: number
  readonly tag?: string
  /** What kind of notification this is, judged by the centre (planning#1042). */
  readonly category?: NotificationCategory
  /** What its rule asks for (planning#1636). Only a person's own app reads it. */
  readonly keepInFront?: NotificationKeepInFront
  /** It tells of a danger: never made quiet for another notification. */
  readonly safety?: true
  readonly deviceId?: number
  readonly eventId?: string
  /** The opaque `dlv_` reference of THIS delivery: a phone push names its notification by it. */
  readonly deliveryRef?: string
  /** The review exchange of this delivery, `review/<dlv>`: set only when a review set was frozen for it. */
  readonly review?: string
  /** The same path INSTEAD of `review`, when the set has no frame or no box (planning#1650). */
  readonly reviewCount?: string
  /** What the opened notification shows first (planning#1715): set only when it has what it names. */
  readonly opensOn?: NotificationOpensOn
  /** The content exchange of this delivery, `content/<dlv>`: set only when content was frozen for it. */
  readonly content?: string
  /** What a phone that draws the content shows while the notification is closed (planning#1607). */
  readonly closed?: ClosedNotificationText
  /** Of a send to a group: the body for the members that draw no content (planning#1627). */
  readonly undrawnBody?: string
  /** The blocks of a raised row, for a notifier that draws nothing (planning#1614). */
  readonly blocks?: CarriedBlocks
  /**
   * Tap-through buttons, each already carrying a minted single-use callback.
   *
   * Built per DELIVERY, not per notification: the token is spent by the first
   * tap, so two targets sharing one would mean the second person's button was
   * dead before they saw it.
   */
  readonly actions?: ReadonlyArray<NotificationAction>
  readonly attachments?: ReadonlyArray<NcNotificationAttachment>
  /**
   * A group's members' own attachments by member target id: the live reference and media paths,
   * registered for that member's owner. A member's entry replaces the group's attachments for it
   * (planning#1259, #1285).
   */
  readonly memberAttachments?: Readonly<Record<string, ReadonlyArray<NcNotificationAttachment>>>
  /** The sender the phone shows: set only on a raised row sent straight to a person's own app. */
  readonly face?: NotificationFace
  /** Declared delivery parameters the rule set for THIS target (D938). */
  readonly delivery?: Readonly<Record<string, DeliveryParamValue>>
  /** What the notification is about (rule, event kind, class) plus a system event's own data. */
  readonly metadata?: Readonly<Record<string, unknown>>
}

/**
 * One attachment on a canonical notification.
 *
 * Named rather than inline because two producers build one now: the media
 * ladder (bytes, optionally published to a URL) and a frozen artifact link a
 * timelapse row carries (URL only, bytes never held).
 */
export interface NcNotificationAttachment {
  /** `live-grant` is an exchange LINK (`url` only), never bytes: see `AttachmentMediaTypeSchema`. */
  readonly mediaType: 'image' | 'gif' | 'video' | 'audio' | 'live-grant' | 'controls-grant'
  /**
   * OPTIONAL, because an attachment may be a link the centre never held the
   * bytes of. The wire `AttachmentSchema` has always allowed url-only —
   * "exactly one of `url` or `bytes` MUST be present" — and the degrade engine
   * expresses a url→bytes fetch as the `needsFetch` directive a bytes-only
   * backend runs.
   */
  readonly bytes?: Uint8Array<ArrayBuffer>
  /**
   * A link the centre never held the bytes of (an external page, a live or controls grant). Hub
   * media never travels as a link: it is named by {@link artifactId}.
   */
  readonly url?: string
  /**
   * The body in the hub `artifacts` store (planning#1404). Inside the centre it rides beside
   * `bytes` (the confirm gate and the AI pass look at the picture); at the send boundary the
   * bytes are dropped, and the notifier reads the body by id, a minted link for a url target.
   */
  readonly artifactId?: string
  readonly mime?: string
  readonly name?: string
  /** The media's size, set on an app delivery's attachment when it was known; absent is unknown. */
  readonly sizeBytes?: number
  /** Stands in for `content` where nothing is drawn: see `AttachmentSchema.undrawn`. */
  readonly undrawn?: true
  /** `artifactId` names a body still being made: see `AttachmentSchema.pending`. */
  readonly pending?: true
}

/**
 * One attachment the media ladder resolved, bytes in hand.
 *
 * Named because three producers build one (the still ladder, the footage cut,
 * the zone crop) and one consumer counts them for the delivered line.
 */
export interface NcResolvedAttachment {
  readonly mediaType: 'image' | 'gif' | 'video' | 'audio'
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly mime: string
  readonly name: string
  /**
   * The clean frame the still was rendered from, only on a flagged row:
   * `resolveAttachments` lifts it onto the result and it never leaves with the attachment.
   */
  readonly reviewSource?: NcImageSource
  /** Why the still shows something other than its row's mode. */
  readonly fallback?: NcImageFallbackReason
  /** When the frame shown was taken. */
  readonly takenAt?: number
}

/** Everything `resolveAttachments` produced: what ships, and a grouped row's tiles. */
interface NcResolvedAttachments {
  readonly attachments: readonly NcResolvedAttachment[]
  readonly grouped: NcGroupedTileSet | null
  readonly cameraPictures: number
  /** The rule asked for a picture, so the bounded wait for one was already spent. */
  readonly stillWaited: boolean
  /** When the frame of the shipped still was taken. */
  readonly stillTakenAt?: number
  /** The clean frame of the SHIPPED still, for a `debugTools` row. */
  readonly reviewSource?: NcImageSource
}

/** The composed picture of the group's members that get it, published. */
interface NcSinglePicture {
  readonly memberIds: readonly string[]
  readonly attachment: NcNotificationAttachment
  readonly artifactIds: readonly string[]
  readonly attachmentRecords: readonly NcHistoryAttachment[]
}

type NcMediaBytes = Pick<NcResolvedAttachment, 'mediaType' | 'bytes' | 'mime' | 'name'>

/** The files of one message as the hub store took them; one it did not take has no id. */
interface NcStoredAttachments {
  readonly attachments: ReadonlyArray<NcMediaBytes & { readonly artifactId?: string }>
  readonly artifactIds: readonly string[]
  readonly attachmentRecords: readonly NcHistoryAttachment[]
}

/** The footage of a row that some recipient does not wait for, and who this send goes to. */
interface NcFootagePlan {
  readonly job: NcFootageJob<NcRuleAiOutcome>
  readonly split: NcFootageSplit
  /** The recipients that said what they do meanwhile. */
  readonly phones: ReadonlyMap<string, TargetLateMedia>
}

/** When a message must have its picture, and when it must be ready to leave (D1334). */
interface NcPushDeadline {
  readonly pictureAt: number
  readonly storedAt: number
}

interface NcTileStillsOptions {
  /** Several tiles may name one camera: keep looking only until it has a picture, rendered as the row asks. */
  readonly perCamera?: boolean
}

/** Who gets the debug still of a flagged send, and where it goes. */
interface NcDebugStillPlan {
  /** The row the still is rendered from. */
  readonly row: NcOutboxEntry
  /** One target's place, or each member's of a group. */
  readonly place: DebugStillPlace | ReadonlyMap<string, DebugStillPlace>
}

/** The debug still, published, beside a picture the rule already sends. */
interface NcDebugStill {
  readonly attachment: NcNotificationAttachment
  readonly artifactIds: readonly string[]
  readonly attachmentRecords: readonly NcHistoryAttachment[]
  readonly source?: NcImageSource
}

/** A grouped row's picture (null: nothing landed) and the stills it was composed from. */
interface NcGroupedMosaicOutcome {
  readonly attachment: NcResolvedAttachment | null
  readonly stills: readonly NcGroupedTileStill[]
}

/**
 * What one footage cut produced, and whether it was even attempted.
 *
 * `attempted` is the load-bearing half: it is what tells the still ladder
 * whether a multi-second wait just happened that it can look again after.
 */
export interface NcFootageResult {
  readonly attempted: boolean
  readonly attachments: readonly NcResolvedAttachment[]
}

/**
 * How an attachment is NAMED on the delivered line — the operator's words, not
 * the wire's: 'still' is what a phone shows as the picture.
 */
export type NcAttachmentKindLabel = 'still' | 'gif' | 'video' | 'audio' | 'live'

/** What a recorded cut contributes to the notification: a gif derived from
 *  the cut and/or the cut itself (D682, D686). */
export type NcRecordedFootageKind = 'gif' | 'video'

/**
 * Why a rule that asked for a gif gets none from the recordings.
 *
 * - `not-self-dating` — the recorded gif belongs to a kind whose source DATES
 *   its own change: a package PICK-UP (D682) and, since D691, an OCCUPANCY
 *   edge. Every other kind keeps what it had before: the ring's gif, or none.
 * - `moment-unknown` — the pick-up or the occupancy edge could not be dated (a
 *   row with no stored instant, D684; an edge with no `observedAt`), so the
 *   only cut on offer is around the CONCLUSION: the empty doormat D682 exists
 *   to remove, the empty parking space D691 does. No gif beats a gif of the
 *   wrong time.
 * - `no-derive` — nothing wired to turn a cut into a gif.
 */
export type NcRecordedGifRefusal = 'not-self-dating' | 'moment-unknown' | 'no-derive'

/**
 * Why a rule that asked for a video gets none from the recordings.
 *
 * - `moment-unknown` — a package PICK-UP that could not be dated (a row
 *   written before D684): the recorded cut on offer is around the CONCLUSION,
 *   the empty doormat as an mp4. Never footage from the wrong time (D682).
 *
 * Every other kind keeps the recorded video it always had — an occupancy edge
 * that fell back included (logged by the anchor line, unchanged here).
 */
export type NcRecordedVideoRefusal = 'moment-unknown'

/** What the recorded cut for one row contributes, and why a kind it asked for
 *  is not among it. */
export interface NcRecordedFootagePlan {
  readonly kinds: readonly NcRecordedFootageKind[]
  /** Present exactly when a recorded cut is wired, the rule asked for a gif,
   *  and the plan carries none. With no cut wired the plan is `{ kinds: [] }`
   *  and names no reason: there is no recorded cut to refuse. */
  readonly gifRefused?: NcRecordedGifRefusal
  /** Same shape, for a video the rule asked for. */
  readonly videoRefused?: NcRecordedVideoRefusal
}

/**
 * What became of one recorded cut the notification waited for (D686). Every
 * variant but `attached` ships the notification without the footage, and each
 * is a different line: a camera that does not record, a wedged recorder and a
 * failed derive are three different fixes.
 */
export type NcRecordedFootageOutcome =
  | {
      readonly kind: 'attached'
      readonly attachments: readonly NcResolvedAttachment[]
      readonly profile: string
      readonly bytes: number
    }
  | { readonly kind: 'cut-refused'; readonly reason: NcRecordedClipRefusal }
  | { readonly kind: 'no-gif' }
  | { readonly kind: 'threw'; readonly error: string }
  | { readonly kind: 'timed-out' }
  | { readonly kind: 'recorder-busy'; readonly busyUntil: number }

/**
 * `work`, or `onTimeout` once `ms` has passed — whichever is first. `work` must
 * never reject. The hard edge of the recorded-footage wait: the recorder's own
 * `deadlineMs` is checked between polls, and an RPC in flight is not.
 */
function settleWithin<T>(work: Promise<T>, ms: number, onTimeout: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(onTimeout), ms)
    void work.then((value) => {
      clearTimeout(timer)
      resolve(value)
    })
  })
}

/** One end-of-window digest, already rendered. */
export interface NcDigestSendInput {
  readonly snoozeId: string
  readonly targetId: string
  readonly title: string
  readonly body: string
  /** How many notifications the window hid for this target (log only). */
  readonly total: number
}

/**
 * A message the Notification Center composes itself, addressed to one target.
 *
 * NOT an outbox row on purpose. The outbox exists so a notification ABOUT AN
 * EVENT survives a crash — the event happened whether or not the hub was up.
 * An arm announcement is about a state the operator is standing in front of:
 * retrying it four minutes later would tell them the alarm armed long after
 * they stopped caring, and a `reason` in the log is the better record.
 */
export interface NcAnnouncementSendInput {
  /** What this announcement is, for the log line. e.g. `alarm-arm`. */
  readonly reason: string
  readonly targetId: string
  readonly title: string
  readonly body: string
  /** The device the announcement is about, so the line is groupable. */
  readonly deviceId?: number
}

export interface NcSendInput {
  readonly addonId: string
  readonly targetId: string
  readonly notification: NcNotificationInput
}

export interface NcDispatcherDeps {
  readonly logger: IScopedLogger
  /**
   * Every word this dispatcher can print.
   *
   * OPTIONAL, and the default is the real thing rather than a stub: a catalog
   * constructed with no snapshot IS the shipped English bundle, which is a
   * complete text set. A wiring that has not read the hub's language setting
   * yet therefore speaks English instead of speaking nothing — the same
   * degrade the store's failure path chooses, for the same reason.
   */
  readonly texts?: NcTextCatalog
  /**
   * Class → palette hex for boxes on a notification picture. Absent: the
   * bundled Dominevo preset. The live painter says so when the cap is unknown.
   */
  readonly paintClass?: (kind: string) => string
  /** `notification-output.listTargets` (cluster catalog, concat-fanned). */
  readonly listTargets: () => Promise<readonly NcTargetRef[]>
  /**
   * The holders the LAST `listTargets` could not read. The catalog is then partial: a target missing
   * from it may live there, so it is transient (retried) and never "deleted", while the targets of
   * the healthy holders are delivered as usual. Absent: the catalog is always whole.
   */
  readonly unreadableTargetHolders?: () => readonly NcUnreadableHolder[]
  /**
   * How many seconds THIS camera's clip ring is holding — the retention its own
   * notification rules asked for (`clip-retention-ask.ts`).
   *
   * A camera whose rules never cut footage is asked to retain nothing, and a
   * camera with an occupancy rule holds a full minute: a single global number
   * is wrong for both of them, in opposite directions, and the one that used to
   * sit here was also stale. Absent ⇒ {@link NC_CLIP_RING_RETENTION_SEC}.
   */
  readonly ringRetentionSecFor?: (deviceId: number) => number
  /** Normalized polygons of the given admin zones (zone-crop attachments).
   *  Best-effort — null/empty skips the crop, never fails the send. */
  readonly getZonePolygons?: (
    deviceId: number,
    zoneIds: readonly string[],
  ) => Promise<ReadonlyArray<ReadonlyArray<{ x: number; y: number }>>>
  /**
   * The device's admin zones, for rendering `{{zones}}` / `{{zone}}` as NAMES.
   *
   * `subject.zones` carries zone IDs — the same ids the rule's `zones.ids`
   * condition matches on, which is correct for matching and unreadable in a
   * body. Before this, a delivered notification read "person on Camera
   * front door in cfeec78c-8d69-…, fa03b60a-5669-…".
   *
   * Rendering-only: conditions keep matching on ids, because a name is not a
   * stable identifier. Best-effort — an unresolvable id renders as the id.
   */
  readonly getZoneNames?: (
    deviceId: number,
  ) => Promise<ReadonlyArray<{ readonly id: string; readonly name: string }>>
  /**
   * The camera's zones with their names and normalised polygons, for the review set frozen on a
   * `debugTools` row (planning#1499). A throw is a named gap in the set, never a failed send.
   */
  readonly getZones?: (deviceId: number) => Promise<readonly ReviewZoneInput[]>
  /** Where a review set is frozen. Absent = no row freezes one, and says so. */
  readonly reviewSets?: NcReviewSetPort
  /** Where a notification's content is frozen (planning#1502). Absent = none is, and says so. */
  readonly contents?: NcContentSetPort
  /**
   * The hub's device template renderer (D1021), for the second pass over a
   * rule's authored text. Absent on a node without it: a rule that carries a
   * device template then falls back to the catalog sentence, and says so.
   */
  readonly renderDeviceTemplates?: NcRenderDeviceTemplates
  /**
   * Cut the event's footage ONCE, in every container the rule asked for.
   *
   * The implementation picks the source (the warm fMP4 seam when the camera has
   * one, the broker's clip ring otherwise) and derives the gif from the video's
   * own bytes, so both attachments always share a window and a resolution. The
   * dispatcher deliberately cannot ask for them separately — that is the defect
   * this shape exists to make unrepresentable.
   *
   * Neither source is the recording: recorded segments are only addressable
   * once finalized, so a segment-cut clip shows the seconds BEFORE the trigger
   * — and a camera that is not recording produced nothing at all. That holds
   * for a LIVE moment, which is every moment this dep is asked about; an
   * anchored moment old enough to be outside the ring is served by
   * {@link cutRecordedClip} instead, where finalization is long done.
   */
  readonly renderEventMedia?: (input: NcEventMediaRequest) => Promise<NcEventMedia>
  /**
   * Cut the clip out of the RECORDINGS, for a moment the ring can no longer
   * serve (`recorded-clip.ts`, bound by the wiring to `recording` +
   * `recording-export`).
   *
   * AWAITED on the delivery path, under {@link NC_RECORDED_FOOTAGE_WAIT_MS}
   * (D686): a notifier is one-shot, so the footage rides the one message or
   * does not ride at all. The bound is handed down as `deadlineMs`, so a render
   * the dispatcher stopped waiting for is abandoned rather than left running.
   *
   * Optional: a wiring without it ships the notification without the footage
   * and the ring refusal says `next: no-clip`.
   */
  readonly cutRecordedClip?: (input: NcRecordedClipRequest) => Promise<NcRecordedClipResult>
  /**
   * Derive the notification gif from a RECORDED clip's bytes (`recorded-gif.ts`,
   * D682) — the same filter chain the broker applies to a ring cut, so a gif of
   * an old moment looks like a gif of a live one.
   *
   * Only ever called after {@link cutRecordedClip} produced the one cut, and
   * inside the same bound. Optional: without it a gif-only rule whose moment
   * the ring lost orders no cut at all, and says so (`no-derive`).
   */
  readonly deriveGifFromClip?: (input: NcRecordedGifRequest) => Promise<NcRecordedGifResult>
  /**
   * Publish attachment bytes into the hub `artifacts` store AND file them in the viewer's
   * artefact gallery. Answers the artifact id (null when the store could not take the body), so a
   * gif/mp4 can name the still as its poster. Optional: absent, a delivery carries no stored
   * media. `meta.readerUserIds` is who may read the body: the recipients plus the rule's owner.
   */
  readonly indexArtifact?: (
    bytes: Uint8Array,
    mime: string,
    meta: NcArtifactPublishMeta,
    reserved?: NcArtifactReservation,
  ) => Promise<{ artifactId: string | null }>
  /**
   * An id for a body still being made, its readers told when to come back (D1334). Null or absent:
   * the message leaves without naming it.
   */
  readonly reserveArtifact?: (
    mime: string,
    meta: NcArtifactPublishMeta,
    window: NcArtifactMaking,
  ) => Promise<NcArtifactReservation | null>
  /** The body of a reserved id will not come. Never rejects. */
  readonly giveUpArtifact?: (reserved: NcArtifactReservation, deviceId: number) => Promise<void>
  /**
   * Who may be told about a row's subject (planning#1589). Absent: a row that states a subject
   * reaches nobody, every other row is sent.
   */
  readonly audience?: Pick<NcAudienceGate, 'judge'>
  /** The owner of a rule, who may read the media of every delivery of it. Absent = no owner. */
  readonly ruleOwnerOf?: (ruleId: string) => Promise<string | undefined>
  /**
   * Mint this delivery's tap-through buttons.
   *
   * Injected rather than reached for, and for the same reason the snooze gate
   * is: the dispatcher knows the rule, the device and WHO this delivery is for,
   * which is everything a token needs — and keeping the registry out of here
   * leaves the minting testable and the dispatcher ignorant of how a callback
   * is authorised. Optional: a wiring without a reachable public URL simply has
   * no buttons.
   */
  readonly buildActions?: (input: NcMintButtonsInput) => Promise<readonly NotificationAction[]>
  /**
   * The delivery index of the app push (planning#1285 S3). With it, a delivery to a kind that
   * declares `live-grant` (the app) names its media and live view by delivery id and path, and the
   * index answers the phone's device credential. Absent: that delivery carries no live view and
   * keeps its media links.
   */
  readonly deliveryIndex?: NcDeliveryIndex
  /**
   * The state-free version of a camera's controls list for one recipient (`cameraControls.listFor`,
   * planning#1438): the `#<version>` of `controls/<dlv>#<version>`. A rejected read goes without the
   * suffix (the reference is still good; the phone just has nothing to compare), and is logged.
   */
  readonly controlsVersion?: (cameraDeviceId: number, ownerUserId: string) => Promise<string | null>
  /** Which of these users may see the device (`auth.usersWhoSeeDevice`); see `live-cameras.ts`. */
  readonly usersWhoSeeDevice?: (
    deviceId: number,
    userIds: readonly string[],
  ) => Promise<readonly string[]>
  /**
   * Whether the device has at least one linked control (`camera-controls.hasLinked`, the linked set
   * the controls list reads). A notification carries a controls reference only when this says yes;
   * a read that throws is unknown and the reference still rides (D49). Absent: no check is made.
   */
  readonly hasLinkedControls?: (deviceId: number) => Promise<boolean>
  /** `notification-output.send`, routed by `addonId`. */
  readonly send: (
    input: NcSendInput,
  ) => Promise<Pick<SendResult, 'success' | 'error' | 'members' | 'skipped'>>
  /** Media-store `listByOwner` (base64-carrying files). */
  /**
   * The `publicEndpoint` base (D734) — the same ladder the artifact and
   * action planes mint on, so buttons, media and the admin page a system
   * event taps into all resolve on ONE host. Optional: absent ⇒ no default
   * tap URL, authored `clickUrl` params still pass through.
   */
  readonly publicUrlBase?: () => Promise<string | null>
  /**
   * The `notificationTaps` role (D709, D734; admin Network page,
   * `local-network.getNotificationEndpoint`) as a link base: the Dominevo app
   * link with the `hub=` it carries, or the hub address flagged for taps. A
   * read that fails is logged and the camera tap opens the hub viewer on the
   * public endpoint, which still opens. Absent ⇒ the same.
   */
  readonly tapBase?: () => Promise<ViewerLinkBase>
  // D476: `'object'`, not `'event'` — the only event-like owner a subject
  // ever carries is an OBJECT event id (see `rule-engine.ts`'s
  // `cleanSourcePreference` for why).
  //
  // `eventScope` is the GENERATION of the event an `'object'` owner id names
  // (`NcEventMediaScope`: camera + the event's own timestamp). Required for
  // `'object'` (D694): an event id is a rowid a deleted record hands to the
  // next insert, so the id alone can name another record's crops. The
  // production reader (`nc-owner-media-reader.ts`) keeps only the rows of that
  // generation and REFUSES an unscoped object read. A track id is random and
  // never reused, and a track-owned read may cross cameras on purpose (a
  // linked camera's still), so it is left unscoped.
  // D694: an `'object'` owner MUST carry its generation at the call site.
  // The production reader (`nc-owner-media-reader.ts`) REFUSES an unscoped
  // object read (empty + ERROR) — the type stays a single signature so the
  // centre wrapper and fakes can share one implementation; the guard
  // `check-object-media-scope-required` keeps the unscoped list path out.
  readonly getMediaForOwner: (
    ownerKind: 'object' | 'track',
    ownerId: string,
    eventScope?: NcEventMediaScope,
  ) => Promise<readonly MediaFileBytes[]>
  /**
   * Where the subject was, over the life of the record — NORMALIZED 0..1, the
   * same space {@link getZonePolygons} answers in, so the dispatcher never has
   * to know a frame's dimensions.
   *
   * Read only for a row that froze `triggerZoneIds`, and only to DROP the
   * candidate stills that show the subject outside the zone that fired the rule
   * (`trigger-zone-still.ts`). Best-effort in every direction: no dep, an empty
   * trail or a throw all leave the ladder exactly as it was.
   */
  readonly getSubjectTrail?: (
    deviceId: number,
    trackId: string,
  ) => Promise<readonly NcSubjectTrailPoint[]>
  /**
   * Every track visible on a camera at an instant (± `toleranceMs`), each with
   * its NORMALISED trail box at that instant — what the debug still
   * draws thin around its subject (D897). Best-effort: absent or throwing, the
   * picture carries the subject's box alone.
   */
  readonly getTracksAt?: (
    deviceId: number,
    timestamp: number,
    toleranceMs: number,
  ) => Promise<readonly NcTrackAtInstant[]>
  /**
   * The duration and energy of a FINISHED appliance cycle, for
   * `{{duration}}` / `{{energy}}`. Absent, rejecting or answering `null`
   * omits that part of the sentence; the notification always goes out.
   */
  readonly resolveApplianceCycleFacts?: NcResolveApplianceCycleFacts
  /** Device display name for templating; null when unknown. */
  readonly getDeviceName: (deviceId: number) => Promise<string | null>
  /**
   * Type and name from the in-process directory, so a rendered device name can
   * carry its type. Absent in tests that only stub `getDeviceName`.
   */
  readonly deviceIdentity?: (deviceId: number) => NcDeviceIdentity | undefined
  /** The zone of the site, for the hours a notification draws. Undefined = not known: the host's. */
  readonly getTimeZone?: () => string | undefined
  /** Warm the device directory (bounded) before a notification is worded; never throws. */
  readonly ensureDeviceNames?: () => Promise<void>
  /**
   * The camera's operator-authored location label (`DeviceInfo.location`),
   * read only for the AI narration pass (`NcRuleAiInput.location`) — WHERE
   * the picture was taken, next to WHICH camera took it. Optional and
   * nullable: an absent dep, a `null` answer or a throw all cost the label
   * and nothing else. Wired off the SAME TTL device-facts cache as
   * {@link getDeviceName} — never a second lookup path.
   */
  readonly getDeviceLocation?: (deviceId: number) => Promise<string | null>
  readonly now?: () => number
  /**
   * Wait, for the bounded still poll ({@link NC_STILL_WAIT_MS}). Injected so a
   * test can drive the poll without spending real seconds; production simply
   * sleeps.
   */
  readonly sleep?: (ms: number) => Promise<void>
  /** Default {@link ASK_INDEX_WRITE_WAIT_MS}. */
  readonly askIndexWriteWaitMs?: number
  /**
   * A frame of a camera at a PAST instant, cut from its clip ring (D691): the
   * picture of a parcel delivery when no stored frame lies near the delivery.
   * Absent = such a delivery ships the whole scene without a box.
   */
  readonly getPastStill?: (
    deviceId: number,
    atMs: number,
  ) => Promise<{ readonly base64: string; readonly contentType: string } | null>
  /**
   * D998: the instant a wake of this linked-shelf owner's camera gives up, or
   * `undefined` when none is in flight (`NcLinkedStillShelf.pendingUntil`).
   * Asked on EVERY poll, because the wake is decided after the row is queued.
   */
  readonly stillDeadline?: (ownerId: string) => number | undefined
  /**
   * The capture behind this linked-shelf owner has ended, whatever it brought: a camera with no
   * picture is not waited for (`NcLinkedStillShelf.isSettled`). Absent = never known.
   */
  readonly stillSettled?: (ownerId: string) => boolean
  /**
   * The capture still running for this media owner (D1334): it settles when the picture is stored,
   * or when none will come. The still wait looks at that instant instead of at its next tick.
   * `undefined` = no capture is running.
   */
  readonly stillLanding?: (ownerId: string) => Promise<void> | undefined
  /**
   * How a device linked to several cameras is shown when its rule stored no choice, and how many
   * cameras may be seen live (D1321). Read at every send. Absent = the defaults.
   */
  readonly cameraPictures?: () => CameraPicturesSettings
  /**
   * The mosaic renderer for a grouped row (D692 §6.2). Injected so a test can make the
   * composition fail; production uses `renderMosaic` (`summary/mosaic-renderer.ts`).
   */
  readonly renderMosaic?: (
    request: MosaicRenderRequest,
    logger: IScopedLogger,
  ) => Promise<MosaicRenderResult>
  /** Target catalog cache TTL (ms). */
  readonly targetCacheTtlMs?: number
  /**
   * Per-target opt-out check (rule.disabledTargetIds). Optional; absent =
   * never opted out. A true result skips the send BENIGNLY — a suppressed
   * target is not a dead-letter (the user asked not to be notified).
   */
  readonly isRuleTargetDisabled?: (ruleId: string, targetId: string) => Promise<boolean> | boolean
  /**
   * Snooze gate. Returns the id of the window silencing this delivery — which
   * is also the moment it is COUNTED for that window's digest — or null.
   *
   * Injected rather than reached for: the dispatcher knows the recipient
   * (`target.ownerUserId`) and the rule, which is everything the decision
   * needs, and keeping the store out of here leaves the gate testable with a
   * function. Optional: an older wiring simply has no snoozes.
   */
  readonly snoozeGate?: (input: NcSnoozeGateInput) => Promise<string | null>
  /** Who stopped which camera for themselves (planning#1504). Absent = nobody stops anything. */
  readonly deviceStops?: NcMyDeviceStopRules
  /**
   * The category of the row (alarm, detections, media, system), judged per event
   * (planning#1042). Absent = the notification carries none, which readers take as `system`.
   */
  readonly categoryOf?: (entry: NcOutboxEntry) => NotificationCategory
  /**
   * Is a media file a raised row names still in the hub store (planning#1504)? `gone` leaves it
   * out of the send; `unknown` (a failed read) keeps it. Absent = never checked.
   */
  readonly raisedMediaState?: (artifactId: string) => Promise<NcRaisedMediaState>
  /**
   * The face of the app behind a raised row (planning#1607), for a person's own app: a group puts
   * its own on. Bounded by its owner and never rejects. Absent = no face.
   */
  readonly raisedFace?: (raise: RaisedFaceSubject) => Promise<NotificationFace | undefined>
  /**
   * AI CONFIRM gate. Injected for the same reason the snooze gate is — and
   * called from a different place for a reason that matters: AFTER the
   * notification is built, on the image it is about to ship.
   *
   * That costs a media resolve for a notification that may be suppressed,
   * which is the opposite trade from the snooze gate. It is the right one:
   * there is nothing to judge before the picture exists, and judging a
   * different crop than the one the recipient sees would make every verdict
   * unfalsifiable (D52).
   *
   * Optional: a wiring without the `llm` cap simply has no gate.
   */
  readonly confirmGate?: (input: NcConfirmGateInput) => Promise<NcOutboxConfirmVerdict>
  /**
   * AI NARRATION — `NcRuleAiAnalyst.analyse`, injected.
   *
   * Runs on the finished notification for the confirm gate's reason (the
   * picture described is the picture shipped) and AFTER it for one more: a
   * suppressed notification must not cost a vision call for a sentence nobody
   * will read.
   *
   * Optional: a wiring without the `llm` cap has no analyst, and every rule
   * delivers exactly as it did before the feature existed.
   */
  readonly ruleAi?: (input: NcRuleAiInput) => Promise<NcRuleAiOutcome>
  /** The analyst's counters, ridden out on the delivery line — `failedOpen`
   *  climbing while `described` stays at zero is the shape of a broken pass. */
  readonly ruleAiStats?: () => NcRuleAiStats
  /**
   * Give back the cooldown window a suppressed fire consumed.
   *
   * The cooldown is spent at ENQUEUE, long before the model has an opinion. A
   * suppressed notification that kept it would leave the camera silent for a
   * window opened on a subject the model rejected — so the next, real one is
   * swallowed. Synchronous and best-effort: the map it edits is in this
   * process, and a rollback that fails costs one window, never a delivery.
   */
  readonly releaseCooldown?: (input: NcCooldownRelease) => void
  /** Gate outcome counters, folded into the delivery line — a gate that always
   *  fails open is invisible without them. */
  readonly confirmStats?: () => NcConfirmOutcomeCounts
}

/** The cooldown window a suppressed delivery gives back. */
export interface NcCooldownRelease {
  readonly key: string
  readonly at: number
  readonly ruleId: string
  readonly deviceId: number
}

export interface NcConfirmOutcomeCounts {
  readonly confirmed: number
  readonly suppressed: number
  readonly failedOpen: number
}

/**
 * What the button minter is told about ONE delivery.
 *
 * `ownerUserId` and `className` are here for the snooze button and are the two
 * halves of the window it would open: WHOSE silence it is (frozen at mint —
 * the tapper is never identified, so the recipient is the only honest answer),
 * and about WHAT. A target nobody owns gets no snooze button at all rather
 * than a button that would open a window for nobody.
 */
export interface NcMintButtonsInput {
  readonly ruleId: string
  readonly ruleName: string
  readonly deviceId: number
  readonly targetId: string
  /** The recipient. Absent for a shared destination nobody owns. */
  readonly ownerUserId?: string
  /** The target's {@link NcTargetRef.discardsUnlock}. */
  readonly discardsUnlock?: boolean
  /** The subject's class, when it has one. */
  readonly className?: string
  /**
   * The system event this notification reports, FROZEN — the row's own
   * `subject.systemEvent`, handed over whole and joined with nothing.
   *
   * It was the `kind` alone until 2026-08-31, which was everything the alarm
   * buttons need (a "disarmed" notification must offer Arm and an "armed" one
   * must offer Disarm) and nothing the UPDATE button needs. That one applies
   * the packages the row named on the node it named, and neither is derivable
   * from a kind. Passing the object rather than growing a second and third
   * scalar keeps the D305 property intact: everything a button acts on is on
   * the row, so a row that drains days late still names the right subject.
   */
  readonly systemEvent?: NcOutboxSystemEvent
}

/** The frozen system event as it sits on a durable row. */
export type NcOutboxSystemEvent = NonNullable<NcOutboxPayload['subject']['systemEvent']>

/**
 * A target's owner as the send gate would read it — or why it could not be read. `people` is set
 * for a group only: the distinct owners of its members. A silence through a group is each of those
 * people's own (planning#1557); the group's `ownerUserId` says who made the group, not who is silenced.
 */
export type NcSnoozeOwnerRead =
  | {
      readonly known: true
      readonly ownerUserId?: string
      readonly people?: readonly string[]
    }
  | { readonly known: false; readonly reason: string }

/** Whose own silence covers a delivery to this target as a whole: nobody's, for a group. */
export function silencedPersonOf(read: NcSnoozeOwnerRead): string | undefined {
  return read.known && read.people === undefined ? read.ownerUserId : undefined
}

/** What the snooze gate decides on. */
export interface NcSnoozeGateInput {
  readonly ruleId: string
  readonly ruleName: string
  readonly targetId: string
  readonly deviceId: number
  /**
   * The devices a message about several of them names (a list, a summary): the gate judges EACH
   * of them and the message is silenced only when every one is. `deviceId` is then only where
   * the row is filed. Absent on a row about one device (D1352).
   */
  readonly deviceIds?: readonly number[]
  /** The target's owner. Absent for a shared destination nobody owns — only a
   *  GLOBAL window can silence one of those. */
  readonly ownerUserId?: string
  /**
   * The subject's class, when it has one.
   *
   * A window is about a camera and a KIND of thing, so the gate cannot decide
   * without it; and a subject that carries none (a device event, a system
   * event) must be visible AS none — a missing field read as "matches every
   * class" would let "silence the cat" swallow a doorbell press.
   */
  readonly className?: string
  /**
   * A GROUPED row's distinct member classes (D692 C4). When present and non-empty the gate
   * judges EVERY one of them and a class-scoped snooze silences the row only if it covers
   * all of them; `className` is then just the primary's. Absent on every other row.
   */
  readonly classNames?: readonly string[]
  /**
   * An `addon-event` row's frozen payload (keys without the `payload_` prefix). Present
   * ONLY on an addon event — a payload-filtered window matches nothing else, and an
   * addon event has no device (its `deviceId` is the system sentinel, not a camera).
   */
  readonly addonEventPayload?: Readonly<Record<string, string>>
  /** The row announces an intrusion: no window silences it, whatever its rule says by now. */
  readonly alarmIntrusion?: true
  readonly at: number
}

const DEFAULT_TARGET_CACHE_TTL_MS = 60_000

/**
 * How long a delivery waits for the "does this device link any control" answer before it treats
 * the answer as unknown and lets the controls reference ride (D49). Delivery is never held by a
 * slow or hung read of another addon.
 */
export const NC_CONTROLS_PRESENCE_TIMEOUT_MS = 1_500

/**
 * A grouped tile is not started with less than this left of the pass budget (or a quarter of
 * the budget, when that is smaller): a call handed ~0 ms can only time out, and would be
 * counted as a no-answer from a model that was never really asked (review T13 L-A).
 */
const NC_CONFIRM_TILE_FLOOR_MS = 1_000

/*
 * The clip window a rule that stores no roll gets is
 * `NC_CLIP_PRE_ROLL_DEFAULT_SEC` / `NC_CLIP_POST_ROLL_DEFAULT_SEC` in
 * `@dominevo/types` (4 / 6) — ONE owner, read by every editor too (D654). It is
 * passed to the broker explicitly even though the addon link fills declared
 * cap defaults: a product decision of the notification, not a coincidence of
 * the broker's own.
 */

/**
 * How long the broker retains the footage window a notification is cut from,
 * when nothing more specific is known about the camera.
 *
 * It used to be a hand-kept MIRROR of `CLIP_RETENTION_SEC` in the stream-broker
 * manager, and it drifted the day that constant moved (25 here against 60
 * there) — which is the whole defect this file's `ringRetentionSecFor` dep
 * removes. Retention is now per camera and DERIVED from the rules
 * (`clip-retention-ask.ts`), so the dispatcher asks for the number that camera
 * actually got instead of restating a global one. This constant survives only
 * as the answer for a wiring that supplies no lookup (a test, a dispatcher
 * built before the plan exists): the smallest window any rule can ask for
 * (4 + 6 + 10), so a fallback can only ever be pessimistic — it can send a cut
 * to the recordings that the ring could still have served, never the reverse.
 */
export const NC_CLIP_RING_RETENTION_SEC = 20

/**
 * How long a notification whose moment the ring has lost waits for its
 * RECORDED cut (and the gif derived from it) before it ships without (D686).
 *
 * The notification is HELD for this: a notifier is one-shot, so the footage
 * rides the single message or does not ride at all. Measured on the
 * 2026-09-30 pick-up on 101: export 1 s, derive 262 ms — so the bound is
 * almost never reached, and when it is the render is queued behind something
 * that holds the recorder's one ffmpeg lane for minutes (a timelapse), which
 * no wait worth holding a notification for would outlast.
 *
 * Why not longer: the outbox drains rows ONE AT A TIME, so this is also the
 * worst case by which every row queued behind this one is delayed. A ring cut
 * of a live moment already blocks the drain for its post-roll (6 s) plus the
 * render; 30 s is the ceiling on top of that, reached only when the recorder
 * is wedged. Why not shorter: a moment that reaches this path is already
 * older than the ring (≥ 20 s, a pick-up ≥ 5 min), so a few more seconds cost
 * the operator nothing, and a bound under ~10 s would drop the gif whenever
 * the recorder is merely busy.
 */
export const NC_RECORDED_FOOTAGE_WAIT_MS = 30_000

/** From the last frame of a GIF to its body in the hub store, as a phone is told to expect it. */
const NC_GIF_MAKING_MS = 3_000
/** Past the longest wait for footage ({@link NC_RECORDED_FOOTAGE_WAIT_MS}) nobody is making it. */
const NC_GIF_GIVE_UP_AFTER_MS = NC_RECORDED_FOOTAGE_WAIT_MS + 15_000
/** The app stops asking five minutes after its first answer: an id is never held that long. */
const NC_GIF_PROMISE_MAX_MS = 4 * 60_000

/** How long a push waits for the hub store to give its GIF an id; it is asked while the still is awaited. */
const NC_RESERVE_WAIT_MS = 1_000
/**
 * The one deadline of a message that is told at once, from the start of its send (D1334): the still is
 * read and drawn within it less {@link NC_STORE_WITHIN_MS}, then stored. A linked camera being woken
 * moves both by as long as it is waited for (D998).
 */
const NC_PUSH_WITHIN_MS = 5_000
const NC_STORE_WITHIN_MS = 1_000

const NO_FOOTAGE: NcFootageResult = { attempted: false, attachments: [] }

export { NC_RECORDER_BUSY_MS } from './recorded-cut-memo.js'

/**
 * The bounded wait for a still when the rule asked for NO footage.
 *
 * Track media lands 1.5–5.5 s after the trigger (device 101, 2026-08-12), so a
 * notification built at the instant of the trigger routinely resolves nothing.
 * A rule that also wants footage gets this for free — the render already blocks
 * 7–8 s and the still is re-resolved after it. A rule that wants only a picture
 * has nothing to piggyback on, so it polls: 3 s at 500 ms, then it ships
 * text-only rather than holding the alarm any longer.
 */
export const NC_STILL_WAIT_MS = 3_000
export const NC_STILL_WAIT_INTERVAL_MS = 500

/**
 * D998 — the longest a sensor notification holds for a linked battery camera
 * that is being woken (`stillDeadline`). A `sent` row is final, so the picture
 * cannot follow the push: it is waited for here, bounded, or never attached.
 * Owners with no wake in flight keep {@link NC_STILL_WAIT_MS}.
 */
export const NC_LINKED_WAKE_WAIT_MS = 15_000

/**
 * How far a still's OWN instant may sit from the trigger and still count as
 * being ABOUT the trigger, for a `delivery: 'immediate'` rule.
 *
 * Derived from {@link TRAIL_MATCH_MAX_MS} rather than repeated: that constant
 * already answers "can the subject's trail speak for this instant", and the two
 * gates run back to back on the same candidate list (moment, then place). If
 * they disagreed, a frame could be judged in-zone for a moment the age gate had
 * already ruled a different one.
 *
 * The value is measured, not chosen: on the 54 live fires of 'Persona su Uscio'
 * a full-scene frame within ±1 s of the trigger existed for 52 (96%) and within
 * ±2 s for 53 (98%), while the frame that produced the operator's report was
 * +4901 ms. Widening this to 5 s would re-admit exactly that frame.
 *
 * It is NOT the ladder's top rung that has to be in band — that rung is the
 * native keyFrame, whose capture misses and retries (36 misses over 105 track
 * starts on device 101 in 6 h), so it is in band only 46% of the time. Holding
 * out for the KIND the rule asked for would wait for the late frame. The gate
 * is the instant; the ladder then runs among the frames that are about it.
 */
export const NC_TRIGGER_STILL_MAX_AGE_MS = TRAIL_MATCH_MAX_MS

/**
 * Which stills a resolve is willing to consider.
 *
 * `trigger-only` is the poll's own standard — a frame from the trigger instant
 * or nothing, so a poll that has not found one yet keeps waiting instead of
 * settling. `any` is the give-up pass: a real picture beats no picture, and the
 * degrade is logged with the frame's age.
 */
export type NcStillFreshness = 'trigger-only' | 'any'

/**
 * Past this age the poll is pointless and only adds latency: the seconds in
 * which this subject's media was being written are long gone, so a row that has
 * been sitting in the outbox (a retry, an unreachable target, a restart) either
 * has its media already or never will.
 */
export const NC_STILL_WAIT_MAX_AGE_MS = 30_000

/**
 * Whether this row's subject can still be photographed AGAIN after its trigger.
 *
 * The one thing that separates a row worth waiting for from a row whose only
 * frame already exists. A live visual track keeps writing media for as long as
 * it is open — its first frame, its periodic snapshots, its last frame all land
 * after the instant a zone condition fired. Every other record is photographed
 * once: an audio window, a device event and a package event are served by the
 * still shelf, which D178 makes take ONE picture for a whole burst, and a
 * `track-end` row is by definition past the last of them.
 *
 * Waiting on the wrong side of this line has cost both ways in production — 3 s
 * of latency on a scream when nothing more was coming, and an empty doorstep on
 * 'Persona su Uscio' when something was.
 */
function canStillGainMedia(entry: NcOutboxEntry): boolean {
  return entry.recordKind === 'object-event'
}

/** Where a still came from when the event's own frame did not land in the bounded wait. */
type NcStillFallbackSource = 'clip-frame' | 'later-frame' | 'none'

/** One row's look at the cut of its moment. `cut` stays null until the cut has answered. */
interface NcClipFrameWatch {
  readonly startedAt: number
  cut: NcClipFrameOutcome | null
}

/**
 * A frame of the clip can stand for this row's still: an immediate rule about a live camera track
 * that asked for a picture. A delivered parcel has its own cut, at its own instant (D1000).
 */
function clipFrameApplies(entry: NcOutboxEntry): boolean {
  return (
    canStillGainMedia(entry) &&
    entry.payload.delivery === 'immediate' &&
    entry.payload.media !== 'none' &&
    !isDeliveredParcel(entry.payload.subject)
  )
}

/**
 * One ANSWERED target catalog, as the delivery path cached it — what the
 * deleted-target prune reads instead of fanning out a catalog read of its own.
 * `generation` moves on every successful, non-empty refresh, so two snapshots
 * with different generations are two independent answers.
 */
export interface NcTargetCatalogSnapshot {
  readonly generation: number
  readonly at: number
  readonly targets: readonly NcTargetRef[]
}

/** The variables that carry a finished cycle's run summary. */
const CYCLE_SUMMARY_VARS = ['duration', 'energy', 'afterDuration', 'usedEnergy'] as const

/**
 * The system-event kinds whose catalog sentence reads `{{nodeName}}` (the ones
 * `nodeName` is declared for in `template-vars.ts`). A row of one of them frozen
 * before the param existed renders the node id instead of a blank.
 */
const NODE_NAME_KINDS: ReadonlySet<string> = new Set([
  'node-online',
  'node-offline',
  'node-restarting',
  'node-updating',
  'server-updated',
  'wrapper-update-available',
  'addon-update-available',
  'server-update-available',
])

export class NcDispatcher {
  private targetCache: ReadonlyMap<string, NcTargetRef> | null = null
  private targetCacheAt = 0
  /** The last `maxConcurrent` seen per target; survives a cache expiry. */
  private readonly lastKnownLimits = new Map<string, number>()
  /** The group targets of the last catalog read; survives a cache expiry like the limits. */
  private readonly lastKnownGroups = new Set<string>()
  private targetCacheGeneration = 0
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>
  private get askIndexWriteWaitMs(): number {
    return this.deps.askIndexWriteWaitMs ?? ASK_INDEX_WRITE_WAIT_MS
  }
  private readonly targetCacheTtlMs: number
  /** The ONE render stage of every notification picture (D897). */
  private readonly imageStage: NcNotificationImageStage
  private readonly texts: NcTextCatalog
  /** One recorded cut per moment, and the recorder-busy breaker (D686). */
  private readonly recordedCuts = new NcRecordedCutMemo()
  /** The footage of a row some recipient does not wait for (D1334). */
  private readonly footageJobs = new NcFootageJobs<NcRuleAiOutcome>()
  /** One ring frame per parcel delivery, whatever the targets and retries (planning#1480). */
  private readonly parcelRingStills = new Map<string, ParcelRingState>()

  /** The clip frames cut for stills, one per camera and moment (planning#1809). Null: no source. */
  private readonly clipFrames: NcClipFrameCuts | null

  private readonly recipientPicturesHost: NcRecipientPicturesHost

  constructor(private readonly deps: NcDispatcherDeps) {
    this.recipientPicturesHost = {
      logger: deps.logger,
      defaultMode: () => this.cameraPictures().linkedCamerasDefault,
      resolveTarget: (id) => this.resolveTarget(id),
    }
    this.now = deps.now ?? ((): number => Date.now())
    this.clipFrames =
      deps.getPastStill === undefined
        ? null
        : new NcClipFrameCuts({ source: deps.getPastStill, now: this.now })
    this.sleep =
      deps.sleep ??
      ((ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms)))
    this.targetCacheTtlMs = deps.targetCacheTtlMs ?? DEFAULT_TARGET_CACHE_TTL_MS
    this.texts = deps.texts ?? new NcTextCatalog()
    this.imageStage = new NcNotificationImageStage({
      logger: deps.logger,
      now: this.now,
      ...(deps.getSubjectTrail !== undefined ? { getSubjectTrail: deps.getSubjectTrail } : {}),
      ...(deps.getTracksAt !== undefined ? { getTracksAt: deps.getTracksAt } : {}),
      ...(deps.getZonePolygons !== undefined ? { getZonePolygons: deps.getZonePolygons } : {}),
      ...(deps.paintClass !== undefined ? { paintClass: deps.paintClass } : {}),
    })
  }

  private cameraPictures(): CameraPicturesSettings {
    return this.deps.cameraPictures?.() ?? CAMERA_PICTURES_DEFAULTS
  }

  /**
   * Drop held recorded cuts past their TTL (re-review R4). Driven by the
   * notification centre's drain tick, so a clip's bytes do not stay resident
   * after the last row that could use them.
   */
  sweepRecordedCuts(now: number): void {
    this.recordedCuts.evictAged(now)
    this.footageJobs.evictAged(now)
  }

  /** How many recorded cuts are held — diagnostics and tests. */
  recordedCutsHeld(): number {
    return this.recordedCuts.size()
  }

  /** The outbox `deliver` executor. */
  async deliver(entry: NcOutboxEntry): Promise<NcDeliverResult> {
    // Per-target opt-out (rule.disabledTargetIds) is a benign send-time skip:
    // no catalog fetch, no outbox dead-letter row — the user opted THIS target
    // out of THIS rule. (The target-level `!enabled` kill-switch below is the
    // separate global opt-out and still dead-letters.)
    if (this.deps.isRuleTargetDisabled !== undefined) {
      const disabled = await this.deps.isRuleTargetDisabled(entry.ruleId, entry.targetId)
      if (disabled) {
        this.deps.logger.debug('notification skipped: target opted out of rule', {
          meta: { ruleId: entry.ruleId, targetId: entry.targetId },
        })
        return { ok: true, ...raiseSuppressed(entry, 'opted-out') }
      }
    }
    const target = await this.resolveTarget(entry.targetId)
    if (target === null) {
      // A target that no longer resolves in the catalog is a GENUINE misconfig
      // (deleted/renamed while a row was in flight) → permanent dead-letter.
      return { ok: false, error: `target not found: ${entry.targetId}`, permanent: true }
    }
    if (!target.enabled) {
      // The target still EXISTS but the operator flipped its own `enabled: false`
      // global kill-switch (muted the destination). That is a deliberate, benign
      // suppression — dead-lettering it would flood history with dead rows and
      // emit a WARN per event forever. Skip benignly (debug), never a dead-letter.
      // Distinct path from the per-rule opt-out gate above, which short-circuits
      // before the catalog is ever fetched.
      this.deps.logger.debug('notification skipped: target globally disabled', {
        meta: { ruleId: entry.ruleId, targetId: target.id, target: target.name },
      })
      return { ok: true, ...raiseSuppressed(entry, 'target-disabled') }
    }
    // Who may be told (planning#1589), BEFORE the snooze gate and before anything is built: a
    // person the subject is hidden from gets no digest line, no stored file and no row either.
    const judged = await audienceAtSend(
      {
        judge: (row) => judgeAudience(this.deps.audience, row),
        resolveTarget: (id) => this.resolveTarget(id),
        logger: this.deps.logger,
      },
      entry,
      target,
    )
    if (judged.kind === 'end') return judged.result
    const { audience } = judged.entry.payload
    const withAudience = (result: NcDeliverResult): NcDeliverResult =>
      audience === undefined ? result : { ...result, audience }
    // Each person's own stop, BEFORE the snooze: a stopped camera owes no digest line.
    const { deviceStops } = this.deps
    if (deviceStops === undefined) {
      return withAudience(await this.deliverTo(judged.entry, judged.target))
    }
    const heard = await stopAtSend(
      { host: deviceStops, resolveTarget: (id) => this.resolveTarget(id) },
      judged.entry,
      judged.target,
    )
    if (heard.kind === 'end') return withAudience(heard.result)
    const result = await this.deliverTo(judged.entry, heard.target)
    return withAudience(withStoppedMembers(result, heard.stopped))
  }

  /**
   * A row whose target is allowed it: `entry.payload.audience` and the members are judged. First
   * the silences, each for the person who set it (`snoozeAtSend`).
   */
  private async deliverTo(entry: NcOutboxEntry, whole: NcTargetRef): Promise<NcDeliverResult> {
    // Snooze — checked HERE, after the target resolves (the window may be
    // personal, and only the target knows whose delivery this is) and BEFORE
    // the notification is built: a silenced notification must not cost a clip
    // render. A silenced send is benign, never a dead-letter — the operator
    // asked for this silence and it ends by itself.
    const { snoozeGate } = this.deps
    if (snoozeGate === undefined) return this.deliverUnsilenced(entry, whole)
    const memberClasses = groupMemberClasses(entry)
    const silence = await snoozeAtSend(
      {
        gate: snoozeGate,
        resolveTarget: (id) => this.resolveTarget(id),
        logger: this.deps.logger,
      },
      entry,
      whole,
      this.snoozeAskOf(entry),
    )
    if (silence.kind === 'send') {
      return withStoppedMembers(
        await this.deliverUnsilenced(entry, silence.target),
        silence.silenced,
      )
    }
    // A dropped branch that logs nothing reads as "never happened", and a
    // snooze is exactly when someone will ask why a camera went quiet.
    this.deps.logger.info('notification suppressed by snooze', {
      tags: { deviceId: entry.deviceId },
      meta: {
        snoozeId: silence.snoozeId,
        ruleId: entry.ruleId,
        targetId: whole.id,
        target: whole.name,
        eventId: entry.recordId,
        // WHICH subject was silenced. A window can now be class-scoped, so
        // "why is 102 quiet" has a second half — quiet about WHAT — and a
        // line that omits it cannot tell a cat window from a whole-camera
        // one.
        class: entry.payload.subject.className ?? null,
        ...(memberClasses.length >= 2 ? { classes: memberClasses } : {}),
        ...(silence.silenced.length > 0
          ? { members: silence.silenced.map(({ targetId }) => targetId) }
          : {}),
      },
    })
    return withStoppedMembers({ ok: true, ...raiseSuppressed(entry, 'snooze') }, silence.silenced)
  }

  /**
   * What the snooze gate is asked about a row, less whose delivery it is. The send gate and every
   * path that judges a row BEFORE it is sent (a list being folded) ask with this, so they agree.
   */
  snoozeAskOf(entry: NcOutboxEntry): NcSnoozeAsk {
    const memberClasses = groupMemberClasses(entry)
    const addonPayload = addonEventPayloadOf(entry)
    const spoken = spokenDevicesOf(entry)
    return {
      ruleId: entry.ruleId,
      ruleName: entry.payload.ruleName,
      deviceId: entry.deviceId,
      ...(spoken !== undefined ? { deviceIds: spoken } : {}),
      ...(entry.payload.subject.className !== undefined
        ? { className: entry.payload.subject.className }
        : {}),
      // A grouped row is judged by ALL its member classes, exactly as the close
      // judged it — the primary's class alone would let a `person` snooze silence a
      // person+dog message (D692 C4, review T9a M-2).
      ...(memberClasses.length >= 2 ? { classNames: memberClasses } : {}),
      ...(addonPayload !== undefined ? { addonEventPayload: addonPayload } : {}),
      ...(isAlarmIntrusionRow(entry) ? { alarmIntrusion: true as const } : {}),
      at: this.now(),
    }
  }

  /** The row past the silences: `target` is without the members left out for theirs. */
  private async deliverUnsilenced(
    entry: NcOutboxEntry,
    target: NcTargetRef,
  ): Promise<NcDeliverResult> {
    // A finished cycle whose closed run says it was not a real one (aborted,
    // a standby blip) is not announced. Judged on the durable run record; an
    // unreadable or still-open run never silences (D49) - the facts come back
    // without `notReal` and the notification goes out as before.
    const cycleFacts = await this.applianceCycleFacts(entry)
    if (cycleFacts.notReal !== undefined) {
      this.deps.logger.info(
        'notification dropped: the finished appliance cycle was not a real run',
        {
          tags: { deviceId: entry.payload.subject.applianceCycle?.deviceId ?? entry.deviceId },
          meta: {
            reason: cycleFacts.notReal,
            ruleId: entry.ruleId,
            targetId: target.id,
            eventId: entry.recordId,
            durationMs: cycleFacts.durationMs,
            energyKwh: cycleFacts.energyKwh,
          },
        },
      )
      this.releaseCooldown(entry)
      return { ok: true }
    }
    const cycleFloor = entry.payload.subject.applianceCycle
    const belowRuleFloor = ruleCycleFloorReason(cycleFloor, cycleFacts)
    if (belowRuleFloor !== null) {
      this.deps.logger.info(
        'notification dropped: the finished appliance cycle is below the rule floor',
        {
          tags: { deviceId: cycleFloor?.deviceId ?? entry.deviceId },
          meta: {
            reason: belowRuleFloor,
            ruleId: entry.ruleId,
            targetId: target.id,
            eventId: entry.recordId,
            durationMs: cycleFacts.durationMs,
            energyKwh: cycleFacts.energyKwh,
            minDurationSec: cycleFloor?.minDurationSec ?? null,
            minEnergyKwh: cycleFloor?.minEnergyKwh ?? null,
          },
        },
      )
      this.releaseCooldown(entry)
      return { ok: true }
    }
    const startedAt = this.now()
    const footage = await this.planFootage(entry, target)
    // A flagged row to a notifier that is not the app also ships the debug still: in place of the
    // rule's picture for a kind that takes one, second for a kind that takes several (planning#1499).
    // One picture per camera or the composed one: decided here, for this recipient (D1321).
    const pictures = await recipientPictures(this.recipientPicturesHost, entry, target)
    const shown = pictures.entry
    const debug = await this.debugStillPlan(shown, target)
    // A grouped row's picture is a mosaic, whose tiles carry no drawing: its still is rendered beside.
    const instead =
      debug?.place === 'instead' &&
      groupedTileMembers(readOutboxGroup(entry.payload.group)) === null
    const buildRow = instead ? debug.row : shown
    const built = await this.buildNotification(
      buildRow,
      target,
      cycleFacts,
      debug === null || instead ? undefined : debug.row,
      pictures,
      footage ?? undefined,
      this.pushDeadline(entry, footage, startedAt),
    )
    // AI CONFIRM — the last gate, and the only one that runs on the finished
    // notification: it judges the image this send is about to carry.
    // A still drawn in place of the picture is for the reader: a model is always shown the clean one.
    const judged = instead ? withCleanPicture(built) : built
    const said = footage?.job.judged ?? null
    const verdict = said === null ? await this.runConfirmGate(buildRow, judged) : said.verdict
    if (verdict !== null && verdict.decision === 'suppressed') {
      // Named, at INFO, with the model's own words. "Why did I not get a
      // notification" is asked per camera, and a gate that silences without a
      // line is indistinguishable from a camera that stopped detecting.
      this.deps.logger.info('notification suppressed by AI confirm', {
        tags: { deviceId: entry.deviceId },
        meta: {
          ruleId: entry.ruleId,
          rule: entry.payload.ruleName,
          targetId: target.id,
          eventId: entry.recordId,
          reason: verdict.reason,
          ...(verdict.count !== undefined ? { count: verdict.count } : {}),
          ...(verdict.tiles !== undefined ? { tiles: verdict.tiles } : {}),
          ...(verdict.model !== undefined ? { model: verdict.model } : {}),
          ...(verdict.failOpen !== undefined ? { cause: verdict.failOpen } : {}),
          latencyMs: verdict.latencyMs,
          ...this.deps.confirmStats?.(),
        },
      })
      this.releaseCooldown(entry)
      footage?.job.drop()
      this.footageJobs.forget(entry.id)
      return { ok: true, confirm: verdict }
    }
    // AI NARRATION — after the gate, so a suppressed notification costs no
    // vision call, and on the SAME picture the gate judged and the recipient
    // will see. Its only possible output is a sentence: it never suppresses.
    const narration =
      said === null ? await this.runRuleAi(buildRow, judged, target) : said.narration
    footage?.job.noteJudged({ verdict, narration })
    // #483: only the fields this target's kind delivers leave the hub.
    const worded = narration === null ? built.notification : built.withAiText(narration.text ?? '')
    const debugRows = await this.occupancyDebugOf(entry, built, narration, verdict)
    const timezone = this.deps.getTimeZone?.()
    const drawnRow = withOccupancyDrawing(entry, {
      logger: this.deps.logger,
      texts: this.texts,
      narration,
      title: worded.title ?? '',
      body: worded.body,
      ...(built.occupancyPlace === undefined ? {} : { place: built.occupancyPlace }),
      debug: debugRows,
      ...(timezone === undefined ? {} : { timezone }),
    })
    // A notifier that is not the app draws no content: it is told in words, under its own. A group
    // carries both bodies, so its app members are not told in words what they draw.
    const told = withDebugWords(
      worded,
      debug === null || debugRows.length === 0
        ? undefined
        : `${worded.body}\n\n${occupancyDebugText(this.texts, debugRows)}`,
      target,
    )
    const deliverable = deliverableNotification(
      drawnRow === entry ? told : { ...told, ...closedField(drawnRow, worded.title) },
      target.fields,
      buildRow.payload.targetSettings,
      target.kind,
    )
    // Placed after the target's own choices: they narrow the rule's media, never the debug tool.
    const notification = withDebugStill(
      deliverable.notification,
      built.debugStill,
      debug?.place ?? null,
    )
    try {
      // The app delivery registers first: its opaque reference is what the push names the
      // delivery by, so it is read after the registration and never invented here.
      // Frozen at most once per send, by the first app recipient that registers.
      let frozen: Promise<ReviewSetRow | undefined> | undefined
      // The content is judged and frozen at most once per send, by the first app recipient too.
      let frozenContent: Promise<string | undefined> | undefined
      const named = await this.byDeliveryId(
        drawnRow,
        target,
        notification,
        async () => (await (frozen ??= this.reviewSetOf(shown, built)))?.id,
        () => (frozenContent ??= this.contentOf(drawnRow)),
      )
      const deliveryRef = this.deps.deliveryIndex?.refOf(entry.id)
      // Only a delivery that froze a set names the bar; a frozen set is awaited, never re-built.
      const reviewed = frozen === undefined ? undefined : await frozen
      const reviewPath =
        reviewed === undefined || deliveryRef === undefined
          ? {}
          : reviewFieldOf(reviewed, deliveryRef)
      // Only the hub's own app has an opened view: reached directly, or by a group, which hands the
      // field to its phones alone.
      const opens =
        isOwnApp(target) || target.memberIds !== undefined
          ? opensOnField({
              entry,
              isCamera: (id) => isCameraIdentity(this.deps.deviceIdentity?.(id)),
              attachments:
                target.memberIds === undefined
                  ? (named.attachments ?? [])
                  : Object.values(named.memberAttachments ?? {}).flat(),
              hasReview: Object.keys(reviewPath).length > 0,
            })
          : {}
      const withContent = frozenContent !== undefined && (await frozenContent) !== undefined
      // A retry of a group send names the members to send again; the others were handled before.
      const earlier = entry.payload.memberRetry
      // A judged row names its members on the first pass too: the group sends to no other.
      const onlyMembers =
        (footage !== null && footage.split.later.length > 0 ? footage.split.early : undefined) ??
        earlier?.members ??
        (entry.payload.audience === undefined ? undefined : target.memberIds)
      // Filed whatever the notifier answers, a throw included: a phone may already hold its id.
      const fileApart = (): Promise<NcFootageFiles> | undefined =>
        footage === null || footage.split.waits
          ? undefined
          : this.fileFootage(entry, target, footage.job, built.posterArtifactId)
      const sending = this.deps.send({
        addonId: target.addonId,
        targetId: target.id,
        notification: {
          ...named,
          ...(deliveryRef === undefined ? {} : { deliveryRef }),
          ...reviewPath,
          ...opens,
          ...(withContent && deliveryRef !== undefined
            ? { content: contentPathOf(deliveryRef) }
            : {}),
          ...(onlyMembers === undefined && target.stoppedMemberIds === undefined
            ? {}
            : {
                metadata: {
                  ...named.metadata,
                  ...(onlyMembers !== undefined
                    ? { [NOTIFICATION_META_RETRY_MEMBERS]: [...onlyMembers] }
                    : {}),
                  ...(target.stoppedMemberIds !== undefined
                    ? { [NOTIFICATION_META_STOPPED_MEMBERS]: [...target.stoppedMemberIds] }
                    : {}),
                  ...(target.barredMemberIds !== undefined
                    ? { [NOTIFICATION_META_BARRED_MEMBERS]: [...target.barredMemberIds] }
                    : {}),
                },
              }),
        },
      })
      const result = await sending.finally(() => void fileApart())
      const late = fileApart()
      const record = await this.sentRecord({ built, notification, verdict, footage })
      const waiting =
        footage === null || result.members === undefined
          ? []
          : stillWaiting(result.members, footage.split.later)
      if (footage !== null && result.members !== undefined && waiting.length > 0) {
        const { early } = footage.split
        this.deps.logger.info('notification sent to the phones that do not wait for its footage', {
          tags: { deviceId: entry.deviceId },
          meta: {
            ruleId: entry.ruleId,
            targetId: target.id,
            eventId: entry.recordId,
            members: early,
            waiting,
            eventToSentMs: this.now() - entry.payload.subject.timestamp,
          },
        })
        return {
          ok: false,
          continues: true,
          error: 'the other members wait for the footage',
          permanent: false,
          retry: waitingRetryOf(result.members, early, waiting),
          told: { members: toldIn(result.members), record },
          ...(late === undefined ? {} : { late }),
        }
      }
      // Everybody it would have reached stopped the camera: it ends like a stopped row.
      if (earlier === undefined && endedByStops(result.members)) {
        return { ok: true, stoppedByRecipient: true }
      }
      // Members whose push never left are retried alone, whatever the group answered (planning#1406).
      const retry = memberRetryOf(result.members, earlier)
      if (retry !== undefined) {
        const error = describeUnreached(result.members ?? [], retry.members)
        this.deps.logger.warn('group delivery left members unsent: they are retried alone', {
          tags: { deviceId: entry.deviceId },
          meta: { ruleId: entry.ruleId, targetId: target.id, members: retry.members, error },
        })
        const alsoTold =
          entry.payload.toldMembers === undefined
            ? {}
            : { told: { members: toldIn(result.members), record } }
        return {
          ok: false,
          error,
          permanent: false,
          retry,
          ...alsoTold,
          ...(late === undefined ? {} : { late }),
        }
      }
      const ended =
        earlier !== undefined && result.members !== undefined
          ? settledRetry(result.members, earlier)
          : undefined
      if (ended?.unreached !== undefined) {
        // A named member was skipped, removed or failed in a way that is not repeated: its reason
        // stays on the row (never silent), and the row is sent when someone was reached.
        this.deps.logger.warn('group retry ended with members unreached', {
          tags: { deviceId: entry.deviceId },
          meta: { ruleId: entry.ruleId, targetId: target.id, unreached: ended.unreached },
        })
        if (!result.success && !earlier?.reached) {
          return { ok: false, error: ended.unreached, permanent: false }
        }
      } else if (!result.success) {
        return { ok: false, error: result.error ?? 'send failed', permanent: false }
      }
      const sentAt = this.now()
      const shipped = attachedKinds(notification.attachments)
      const dropped = droppedKinds(entry, shipped)
      this.deps.logger.info('notification delivered', {
        tags: { deviceId: entry.deviceId },
        meta: {
          ruleId: entry.ruleId,
          target: target.name,
          kind: target.kind,
          recordKind: entry.recordKind,
          // What the kind does not deliver, named (D391): a title-only speaker
          // that never reads the body must say so on its own delivery line.
          ...(deliverable.dropped.length > 0 ? { fieldsDropped: deliverable.dropped } : {}),
          // Whether a tap link LEFT the hub (D391, planning#1013): read off the
          // notification handed to the notifier, never the one built earlier.
          // Origin + path only — the query can carry signed params.
          tap: tapTrace(notification.clickUrl),
          ...(built.notification.clickUrl !== undefined && notification.clickUrl === undefined
            ? { tapDropped: true }
            : {}),
          ...(deliverable.titleFromBody ? { titleFromBody: true } : {}),
          // What the person asked to open on, when this notification or notifier has no such view.
          ...(entry.payload.targetSettings?.opensOn !== undefined && opens.opensOn === undefined
            ? { opensOnDropped: entry.payload.targetSettings.opensOn }
            : {}),
          // What this target's own settings (D1032) took out of the send.
          ...(deliverable.narrowed.length > 0 ? { narrowedByTarget: deliverable.narrowed } : {}),
          // The gate's verdict rides out WITH the delivery, counters included:
          // `failedOpen` climbing while `suppressed` stays at zero is the only
          // way a permanently-open gate is distinguishable from a working one.
          ...(verdict !== null
            ? {
                confirm: verdict.decision,
                confirmReason: verdict.reason,
                ...(verdict.failOpen !== undefined ? { confirmCause: verdict.failOpen } : {}),
                ...(verdict.model !== undefined ? { confirmModel: verdict.model } : {}),
                ...(verdict.tiles !== undefined ? { confirmTiles: verdict.tiles } : {}),
                confirmMs: verdict.latencyMs,
                ...this.deps.confirmStats?.(),
              }
            : {}),
          // The narration's outcome rides out the same way and for the same
          // reason: a pass that always fails open is otherwise invisible on
          // every line this delivery produces.
          ...(narration !== null
            ? {
                aiShape: entry.payload.ai?.shape,
                aiImages: narration.images,
                aiChars: narration.text?.length ?? 0,
                ...(narration.failure !== undefined ? { aiCause: narration.failure } : {}),
                ...(narration.model !== undefined ? { aiModel: narration.model } : {}),
                ...(narration.agreed !== undefined ? { aiAgreed: narration.agreed } : {}),
                ...(narration.observedCount !== undefined
                  ? { aiCount: narration.observedCount }
                  : {}),
                aiMs: narration.latencyMs,
                ...this.deps.ruleAiStats?.(),
              }
            : {}),
          // Provenance — see the matching line in the center. The outbox entry
          // has carried these all along; only the log omitted them.
          eventId: entry.recordId,
          ...(entry.trackId !== undefined ? { trackId: entry.trackId } : {}),
          // From what happened to the message leaving, and how old its picture was then (D1334).
          eventToSentMs: sentAt - entry.payload.subject.timestamp,
          // Where that time went (planning#1809): before the row was written (detection and
          // evaluation), from the row to the start of this send (the drain, or a retry's
          // backoff: `attempt`), and inside the send. The three add up to `eventToSentMs`.
          eventToQueuedMs: entry.createdAt - entry.payload.subject.timestamp,
          queuedToSendMs: startedAt - entry.createdAt,
          sendMs: sentAt - startedAt,
          attempt: entry.attempts + 1,
          ...(built.stillTakenAt !== undefined
            ? { pictureAgeMs: sentAt - built.stillTakenAt }
            : {}),
          // WHAT arrived, and what the rule asked for and did not get. Without
          // these two the only way to tell a gif-only notification from a
          // complete one was to open the phone: the audit that produced this
          // change had to reconstruct 15 deliveries from media rows by hand.
          attachments: shipped,
          ...(dropped.length > 0 ? { dropped } : {}),
          ...(late === undefined ? {} : { footage: 'still being made' }),
        },
      })
      this.footageJobs.forget(entry.id)
      return {
        ok: true,
        ...(late === undefined ? {} : { late }),
        // planning#1481: only a send that reached every recipient covers another rule's row.
        // A finished retry covers when every member now got it, those of the first pass included.
        ...((
          ended !== undefined
            ? ended.delivered && result.skipped === undefined
            : deliveredEverywhere(result)
        )
          ? { delivered: true }
          : {}),
        ...(ended?.unreached !== undefined ? { unreached: ended.unreached } : {}),
        ...record,
      }
    } catch (err) {
      return { ok: false, error: String(err), permanent: false }
    }
  }

  /**
   * What the row keeps of a send: its words, and the ids THIS send shipped — never re-derived, so a
   * row can only name an artefact its own delivery produced. A GIF still being made is named by the
   * id it will have, so the history shows it as being made (D1334).
   */
  private async sentRecord(sent: {
    readonly built: NcBuiltNotification
    readonly notification: NcNotificationInput
    readonly verdict: NcOutboxConfirmVerdict | null
    readonly footage: NcFootagePlan | null
  }): Promise<NcSentRecord> {
    const { built, notification, verdict, footage } = sent
    const promised =
      footage === null || footage.split.waits
        ? null
        : await footage.job.reserved(NC_RESERVE_WAIT_MS)
    const making: readonly string[] = promised === null ? [] : [promised.artifactId]
    const artifactIds = [...built.artifactIds, ...making]
    const attachments: readonly NcHistoryAttachment[] = [
      ...built.attachmentRecords,
      ...making.map((artifactId) => ({ kind: 'gif' as const, artifactId })),
    ]
    return {
      ...(verdict !== null ? { confirm: verdict } : {}),
      ...(promised === null ? {} : { promisedArtifactId: promised.artifactId }),
      ...(artifactIds.length > 0 ? { artifactIds } : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(notification.title !== undefined && notification.title.length > 0
        ? { renderedTitle: notification.title }
        : {}),
      ...(notification.body.length > 0 ? { renderedBody: notification.body } : {}),
      ...(built.liveOmitted !== undefined ? { liveOmitted: built.liveOmitted } : {}),
    }
  }

  /**
   * Ask the AI confirm gate about THIS notification, or `null` when the row
   * carries no policy / the gate is not wired.
   *
   * The image handed over is the first IMAGE attachment of the finished
   * notification — which is the zone crop when the rule asked for one, and the
   * policy still otherwise, because that is the order `resolveAttachments`
   * built them in. No second selection ladder: a gate with its own idea of
   * "the best picture" is a gate judging something the recipient never sees.
   * One picture per camera is judged as their mosaic (`confirm-picture.ts`).
   *
   * A GROUPED row (two or more members) never reaches that path: it is judged
   * on the tiles its mosaic was composed from ({@link judgeGrouped}), and the
   * composite is never a model input (D52, D154) — not even as a fallback.
   *
   * A `null` image is passed THROUGH rather than short-circuited: whether "no
   * picture" means fire or suppress belongs to the policy, and the row must
   * still record that the gate ran.
   *
   * Never throws. A gate that explodes delivers — the same fail-open posture
   * the gate applies internally, applied once more at the seam, because a
   * programming error here would otherwise mute every camera at once.
   */
  private async runConfirmGate(
    entry: NcOutboxEntry,
    built: NcBuiltNotification,
  ): Promise<NcOutboxConfirmVerdict | null> {
    const gate = this.deps.confirmGate
    const confirm = entry.payload.confirm
    if (gate === undefined || confirm === undefined) return null
    if (built.grouped !== null) return this.judgeGrouped(entry, confirm, built.grouped)
    try {
      const image = await confirmPictureOf(
        { logger: this.deps.logger, stillOf: (row) => this.resolveAttachment(row, 'any') },
        entry,
        built,
      )
      return await gate(this.confirmInput(entry, confirm, image, entry.payload.subject.className))
    } catch (err) {
      this.deps.logger.warn('confirm gate threw — delivering unjudged', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, eventId: entry.recordId, error: String(err) },
      })
      return null
    }
  }

  private confirmInput(
    entry: NcOutboxEntry,
    confirm: NcOutboxConfirmPolicy,
    image: NcConfirmGateInput['image'],
    className: string,
  ): NcConfirmGateInput {
    return {
      ruleId: entry.ruleId,
      ruleName: entry.payload.ruleName,
      deviceId: entry.deviceId,
      recordId: entry.recordId,
      className,
      confirm,
      image,
    }
  }

  /**
   * A grouped row's confirm (D692 §6.2 item 9): the tiles the mosaic was composed from.
   *
   * No tile landed ⇒ ONE call with NO image, so the gate's own no-image policy decides —
   * never the composite (there is none to ship, and a composite is disqualified as model
   * input anyway), and never a second media read that could find a different picture. One
   * tile landed ⇒ that still is what ships (a mosaic of one is the still), and judging it is
   * judging what ships.
   */
  private async judgeGrouped(
    entry: NcOutboxEntry,
    confirm: NcOutboxConfirmPolicy,
    grouped: NcGroupedTileSet,
  ): Promise<NcOutboxConfirmVerdict | null> {
    if (grouped.stills.length > 0) return this.judgeTiles(entry, confirm, grouped.stills)
    const gate = this.deps.confirmGate
    if (gate === undefined) return null
    if (entry.payload.media === 'none') {
      // No tile was sought: "no raw tile landed" would be untrue of a rule that ships none.
      this.deps.logger.debug('grouped confirm: the rule ships no picture', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, rule: entry.payload.ruleName, eventId: entry.recordId },
      })
    } else {
      this.deps.logger.info('grouped confirm: no raw tile landed — the composite is never judged', {
        tags: { deviceId: entry.deviceId },
        meta: {
          ruleId: entry.ruleId,
          rule: entry.payload.ruleName,
          windowKey: grouped.windowKey,
          eventId: entry.recordId,
          members: grouped.members,
          tiles: 0,
          media: entry.payload.media,
        },
      })
    }
    try {
      return await gate(this.confirmInput(entry, confirm, null, entry.payload.subject.className))
    } catch (err) {
      this.deps.logger.warn('confirm gate threw — delivering unjudged', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, eventId: entry.recordId, error: String(err) },
      })
      return null
    }
  }

  /**
   * ANY tile confirmed ⇒ confirmed (the first one ends the pass); suppressed only when every
   * tile answered no (or gave no answer the row's `onTimeout: 'suppress'` turns into a no).
   * A tile the gate could not judge and that fails open — a fail-open verdict, a throw, or a
   * tile the budget never reached under the default policy — is not a rejection: the
   * message goes out, with a failed-open verdict that carries the counts.
   *
   * ONE `confirm.timeoutMs` bounds the WHOLE pass, not each tile (review T13 H-1): a delivery
   * holds its in-flight slot (and its target's concurrency slot) until it settles, so six
   * tiles at a full timeout each would hold that slot for six times the bound. Each tile is given what is left of the budget as its own
   * timeout, and no tile starts once it is spent. Tiles run one after another, so one row
   * never exceeds the gate's per-device pending bound. Each tile is asked about ITS member's
   * class (review T13 H-2).
   */
  private async judgeTiles(
    entry: NcOutboxEntry,
    confirm: NcOutboxConfirmPolicy,
    stills: readonly NcGroupedTileStill[],
  ): Promise<NcOutboxConfirmVerdict | null> {
    const gate = this.deps.confirmGate
    if (gate === undefined) return null
    const startedAt = this.now()
    const budgetMs = confirm.timeoutMs ?? NC_CONFIRM_FALLBACK_TIMEOUT_MS
    const suppressesNoAnswer = confirm.onTimeout === 'suppress'
    let confirmed = 0
    let rejected = 0
    let noAnswer = 0
    let unjudged = 0
    let untried = 0
    let firstRejected: NcOutboxConfirmVerdict | undefined
    let firstNoAnswer: NcOutboxConfirmVerdict | undefined
    let firstFailedOpen: NcOutboxConfirmVerdict | undefined
    let threw = 0
    const counts = (): NcConfirmTileCounts => ({ confirmed, rejected, noAnswer, unjudged, untried })
    for (const [index, still] of stills.entries()) {
      const remainingMs = budgetMs - (this.now() - startedAt)
      if (remainingMs < Math.min(NC_CONFIRM_TILE_FLOOR_MS, budgetMs / 4)) {
        untried = stills.length - index
        if (suppressesNoAnswer) noAnswer += untried
        else unjudged += untried
        this.deps.logger.warn('grouped confirm: the pass budget is spent — tiles left unjudged', {
          tags: { deviceId: entry.deviceId },
          meta: {
            ruleId: entry.ruleId,
            rule: entry.payload.ruleName,
            eventId: entry.recordId,
            budgetMs,
            judged: index,
            untried,
            onTimeout: suppressesNoAnswer ? 'suppress' : 'fire',
          },
        })
        break
      }
      let verdict: NcOutboxConfirmVerdict
      try {
        verdict = await gate(
          this.confirmInput(
            entry,
            { ...confirm, timeoutMs: remainingMs },
            { bytes: still.bytes, mime: still.mime },
            still.className,
          ),
        )
      } catch (err) {
        unjudged += 1
        threw += 1
        this.deps.logger.warn('confirm gate threw on a tile — that tile is not a rejection', {
          tags: { deviceId: entry.deviceId },
          meta: {
            ruleId: entry.ruleId,
            eventId: entry.recordId,
            trackId: still.trackId,
            error: String(err),
          },
        })
        continue
      }
      if (verdict.decision === 'confirmed') {
        confirmed += 1
        return { ...verdict, latencyMs: this.now() - startedAt, at: startedAt, tiles: counts() }
      }
      if (verdict.decision === 'suppressed' && verdict.failOpen !== undefined) {
        // The gate got NO answer and the row asked a no-answer to suppress: it suppresses,
        // but it is not a model saying no (review T13 L-5).
        noAnswer += 1
        firstNoAnswer ??= verdict
      } else if (verdict.decision === 'suppressed') {
        rejected += 1
        firstRejected ??= verdict
      } else {
        unjudged += 1
        firstFailedOpen ??= verdict
      }
    }
    const tiles = counts()
    const latencyMs = this.now() - startedAt
    this.deps.logger.debug('grouped confirm judged every tile without a confirmation', {
      tags: { deviceId: entry.deviceId },
      meta: { ruleId: entry.ruleId, eventId: entry.recordId, ...tiles, latencyMs },
    })
    if (unjudged > 0) {
      // Something could not be judged and fails open: the message goes out, and the row
      // records that the gate RAN and what it saw — never "no verdict" (review T13 M-2).
      return firstFailedOpen !== undefined
        ? { ...firstFailedOpen, latencyMs, at: startedAt, tiles }
        : {
            decision: 'failed-open',
            reason:
              threw > 0
                ? `the gate threw on ${String(threw)} of ${String(stills.length)} tiles`
                : `the pass budget of ${String(budgetMs)}ms was spent before ${String(untried)} of ${String(stills.length)} tiles`,
            failOpen: threw > 0 ? 'error' : 'timeout',
            latencyMs,
            at: startedAt,
            tiles,
          }
    }
    // A model that said no outranks a tile that gave no answer as the row's representative.
    const representative = firstRejected ?? firstNoAnswer
    return representative !== undefined
      ? { ...representative, latencyMs, at: startedAt, tiles }
      : {
          decision: 'suppressed',
          reason: `the pass budget of ${String(budgetMs)}ms was spent before any tile answered`,
          failOpen: 'timeout',
          latencyMs,
          at: startedAt,
          tiles,
        }
  }

  /**
   * Ask the AI analyst to describe THIS notification, or `null` when the row
   * carries no policy, no analyst is wired, or there is NOTHING TO LOOK AT.
   *
   * ## Zero frames skips the pass entirely
   *
   * Not "asks about zero pictures and fails open" — skips. A text-only
   * notification is the ordinary outcome for a doorbell whose snapshot timed
   * out, a sound whose camera did not answer, or an emptied occupancy scope,
   * and an analyst asked about no images confabulates. It is also not a
   * failure, so it must not climb the fail-open counter that exists to make a
   * genuinely broken model visible.
   *
   * ## The two detection paths get DIFFERENT inputs
   *
   * An `immediate` row is one moment, so it gets THE frame the recipient is
   * about to see — the confirm gate's rule (D52), for the same reason: a
   * sentence about a different rectangle is a sentence about a different
   * notification.
   *
   * A GROUPED row (D692) is several subjects at one moment, so it gets one
   * frame per subject: the tiles its mosaic was composed from, each named by
   * its class — never the composite, and nothing at all when no tile landed.
   *
   * A `track-end` row is a passage that has CLOSED, so it gets the passage:
   * up to {@link NC_RULE_AI_TRACK_FRAMES} whole-scene frames spanning the
   * track, oldest first. Handing it the single shipped still would ask "what
   * happened" of one instant, which is the immediate question wearing the
   * track prompt.
   *
   * Never throws. The analyst fails open internally; this catch covers the
   * TRANSPORT (the AI addon not installed, a runner respawning mid-call),
   * because a throw here would otherwise cost the notification.
   */
  private async runRuleAi(
    entry: NcOutboxEntry,
    built: NcBuiltNotification,
    target: NcTargetRef,
  ): Promise<NcRuleAiOutcome | null> {
    const analyse = this.deps.ruleAi
    const policy = entry.payload.ai
    if (analyse === undefined || policy === undefined) return null
    const grouped = policy.shape === 'detection-track' ? null : built.grouped
    const frames = await this.ruleAiFrames(entry, built, policy.shape)
    if (frames.length === 0) {
      // Named, at DEBUG: it is not a fault, but "why did my AI rule say
      // nothing" is asked per camera and silence is not an answer. A grouped row
      // whose every tile failed to land says so: it is never narrated from the
      // composite (D52, D154), so the reason is not "text-only".
      this.deps.logger.debug('notification AI skipped — no picture to describe', {
        tags: { deviceId: entry.deviceId },
        meta: {
          ruleId: entry.ruleId,
          eventId: entry.recordId,
          shape: policy.shape,
          ...(grouped !== null
            ? { reason: 'grouped-no-raw-tile', windowKey: grouped.windowKey }
            : {}),
        },
      })
      return null
    }
    // A grouped row of two or more landed tiles names each still's class, in order; one
    // landed tile is what ships, and it is asked about as the plain still of ITS subject.
    const groupedStills = grouped?.stills ?? []
    const soleStill = groupedStills.length === 1 ? groupedStills[0] : undefined
    // WHERE the camera is — best-effort, and only the label is at stake: a
    // port that is absent, answers null or throws leaves the field off the
    // input, which renders the prompt exactly as before the label existed.
    const locate = this.deps.getDeviceLocation
    const location = locate === undefined ? null : await locate(entry.deviceId).catch(() => null)
    const input: NcRuleAiInput = {
      ruleId: entry.ruleId,
      ruleName: entry.payload.ruleName,
      deviceId: entry.deviceId,
      deviceName: built.deviceName,
      ...(location !== null && location.trim().length > 0 ? { location } : {}),
      recordId: entry.recordId,
      className: soleStill?.className ?? entry.payload.subject.className,
      ...(groupedStills.length >= 2 ? { subjects: groupedStills.map((t) => t.className) } : {}),
      policy,
      // The rule's language, else the one this hub's texts are served in —
      // which IS the rule owner's language, because that is the only language
      // this hub has. Never per recipient: one notification, one generation.
      language: policy.language ?? this.texts.language,
      // THE TARGET decides the default. `bodyMaxLen` is what the kind declares
      // and what the degrade engine truncates on, so asking for more words than
      // it can carry is asking to be cut mid-word.
      maxWords: ruleAiWordCap(policy.maxWords, target.bodyMaxLen),
      frames,
    }
    try {
      return await analyse(input)
    } catch (err) {
      this.deps.logger.warn('notification AI threw — delivering without its sentence', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, eventId: entry.recordId, error: String(err) },
      })
      return null
    }
  }

  /**
   * The pictures the analyst is shown — never a composite (D52, D154):
   *  - `detection-track`: the passage, oldest first;
   *  - a GROUPED row: the tiles its mosaic was composed from, resolved once
   *    ({@link NcBuiltNotification.grouped}); none landed ⇒ none, never the shipped picture;
   *  - a linked set: its raw per-camera tiles (ADR 0632); none landed ⇒ the shipped picture;
   *  - anything else: the picture that ships.
   */
  private async ruleAiFrames(
    entry: NcOutboxEntry,
    built: NcBuiltNotification,
    shape: NcRuleAiInput['policy']['shape'],
  ): Promise<readonly NcRuleAiFrame[]> {
    if (shape === 'detection-track') return this.trackNarrationFrames(entry)
    if (built.grouped !== null) {
      return built.grouped.stills.map((t) => ({ bytes: t.bytes, mime: t.mime }))
    }
    const tiles = await this.linkedAnalysisFrames(entry)
    return tiles.length > 0 ? tiles : shippedFrames(built.notification)
  }

  /** A linked set's raw per-camera tiles (`subject.analysisTiles`), in
   *  camera order — one frame per camera whose picture landed. Best-effort: an
   *  owner that answers nothing or throws is left out (a blank frame is never
   *  handed to a model), and no owners at all is `[]`. */
  private async linkedAnalysisFrames(entry: NcOutboxEntry): Promise<readonly NcRuleAiFrame[]> {
    const tiles = entry.payload.subject.analysisTiles ?? []
    const frames: NcRuleAiFrame[] = []
    for (const { ownerId, cameraId } of tiles) {
      const file = await this.linkedStillFile(entry, ownerId, cameraId)
      const bytes = file === undefined ? null : decodeStillBytes(file.base64)
      if (bytes !== null) frames.push({ bytes, mime: 'image/jpeg' })
    }
    return frames
  }

  /** One linked-camera shelf owner's still — `keyFrameSmall`, else whatever it
   *  holds. `undefined` when it holds nothing or the read throws (said at DEBUG
   *  on `cameraId`, the camera the picture is of: the caller decides whether
   *  the absence is worth a line of its own). */
  private async linkedStillFile(
    entry: NcOutboxEntry,
    ownerId: string,
    cameraId: number,
  ): Promise<MediaFileBytes | undefined> {
    try {
      const files = await this.deps.getMediaForOwner('track', ownerId)
      return files.find((f) => f.kind === 'keyFrameSmall') ?? files[0]
    } catch (err) {
      this.deps.logger.debug('linked camera picture read failed', {
        tags: { deviceId: cameraId },
        meta: { recordId: entry.recordId, ownerId, error: String(err) },
      })
      return undefined
    }
  }

  /** The whole-scene frames spanning a CLOSED track, oldest first. Best-effort
   *  in every direction: no track id, a throwing read or an empty store all
   *  leave the pass with nothing, which skips it. */
  private async trackNarrationFrames(entry: NcOutboxEntry): Promise<readonly NcRuleAiFrame[]> {
    const trackId = entry.payload.subject.trackId
    if (trackId === undefined) return []
    try {
      const files = await this.deps.getMediaForOwner('track', trackId)
      return pickTrackNarrationFrames(files, NC_RULE_AI_TRACK_FRAMES).flatMap((file) => {
        const bytes = decodeStillBytes(file.base64)
        return bytes === null ? [] : [{ bytes, mime: 'image/jpeg', atMs: file.timestamp }]
      })
    } catch (err) {
      this.deps.logger.debug('track narration media read failed', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, trackId, error: String(err) },
      })
      return []
    }
  }

  /**
   * Hand back the cooldown windows a suppressed delivery consumed: the single `cooldown` of
   * a plain row AND every per-class stamp of a grouped one (D692 §3.6). Each key goes
   * through the same dep, which releases it only if no later fire has replaced it, and one
   * key that fails never keeps the others consumed.
   */
  private releaseCooldown(entry: NcOutboxEntry): void {
    const release = this.deps.releaseCooldown
    if (release === undefined) return
    const stamps = [
      ...(entry.payload.cooldown !== undefined ? [entry.payload.cooldown] : []),
      ...(entry.payload.cooldowns ?? []),
    ]
    for (const stamp of stamps) {
      try {
        release({
          key: stamp.key,
          at: stamp.at,
          ruleId: entry.ruleId,
          deviceId: entry.deviceId,
        })
      } catch (err) {
        this.deps.logger.warn('cooldown rollback failed — the window stays consumed', {
          tags: { deviceId: entry.deviceId },
          meta: { ruleId: entry.ruleId, key: stamp.key, error: String(err) },
        })
      }
    }
  }

  /**
   * Deliver ONE end-of-window snooze digest to one target.
   *
   * Best-effort by design, and the return value says which it was rather than
   * throwing: the caller marks the window handled either way, because a digest
   * retried every drain tick for hours is worse than a digest missed once — and
   * a partially-delivered one must never be re-sent to the targets that already
   * have it. A failure is logged with the window id, so a missing summary is a
   * findable line rather than a silence inside a silence.
   *
   * The digest carries no media and no `tag`: it is not an event, and tagging
   * it with a rule id would let a phone collapse it into the very
   * notifications it is reporting on.
   */
  async deliverDigest(input: NcDigestSendInput): Promise<boolean> {
    let target: NcTargetRef | null
    try {
      target = await this.resolveTarget(input.targetId)
    } catch (err) {
      this.deps.logger.warn('snooze digest: target catalog unreachable', {
        meta: { snoozeId: input.snoozeId, targetId: input.targetId, error: String(err) },
      })
      return false
    }
    if (target === null || !target.enabled) {
      this.deps.logger.warn('snooze digest: target gone or disabled', {
        meta: { snoozeId: input.snoozeId, targetId: input.targetId },
      })
      return false
    }
    try {
      const result = await this.deps.send({
        addonId: target.addonId,
        targetId: target.id,
        notification: deliverableNotification(
          { title: input.title, body: input.body, priority: 2 },
          target.fields,
        ).notification,
      })
      if (!result.success) {
        this.deps.logger.warn('snooze digest send failed', {
          meta: { snoozeId: input.snoozeId, targetId: target.id, error: result.error },
        })
        return false
      }
      this.deps.logger.info('snooze digest delivered', {
        meta: { snoozeId: input.snoozeId, target: target.name, hidden: input.total },
      })
      return true
    } catch (err) {
      this.deps.logger.warn('snooze digest send threw', {
        meta: { snoozeId: input.snoozeId, targetId: target.id, error: String(err) },
      })
      return false
    }
  }

  /**
   * Send a Notification-Center-composed message to ONE target.
   *
   * Never throws and never retries — see {@link NcAnnouncementSendInput}. Every
   * way of not delivering produces a line: an announcement that silently did
   * not arrive is indistinguishable from the alarm not having armed, which is
   * the exact confusion this feature exists to remove.
   */
  async deliverAnnouncement(input: NcAnnouncementSendInput): Promise<boolean> {
    const tags = input.deviceId !== undefined ? { deviceId: input.deviceId } : undefined
    let target: NcTargetRef | null
    try {
      target = await this.resolveTarget(input.targetId)
    } catch (err) {
      this.deps.logger.warn('announcement: target catalog unreachable', {
        ...(tags !== undefined ? { tags } : {}),
        meta: { reason: input.reason, targetId: input.targetId, error: String(err) },
      })
      return false
    }
    if (target === null || !target.enabled) {
      this.deps.logger.warn('announcement: target gone or disabled', {
        ...(tags !== undefined ? { tags } : {}),
        meta: { reason: input.reason, targetId: input.targetId },
      })
      return false
    }
    try {
      const result = await this.deps.send({
        addonId: target.addonId,
        targetId: target.id,
        notification: deliverableNotification(
          {
            title: input.title,
            body: input.body,
            priority: 2,
            ...(input.deviceId !== undefined ? { deviceId: input.deviceId } : {}),
          },
          target.fields,
        ).notification,
      })
      if (!result.success) {
        this.deps.logger.warn('announcement send failed', {
          ...(tags !== undefined ? { tags } : {}),
          meta: { reason: input.reason, targetId: target.id, error: result.error },
        })
        return false
      }
      this.deps.logger.info('announcement delivered', {
        ...(tags !== undefined ? { tags } : {}),
        meta: { reason: input.reason, target: target.name },
      })
      return true
    } catch (err) {
      this.deps.logger.warn('announcement send threw', {
        ...(tags !== undefined ? { tags } : {}),
        meta: { reason: input.reason, targetId: target.id, error: String(err) },
      })
      return false
    }
  }

  /** Device display names for a set of ids, for the digest's lines. */
  async resolveDeviceNames(deviceIds: readonly number[]): Promise<ReadonlyMap<number, string>> {
    const out = new Map<number, string>()
    for (const id of new Set(deviceIds)) {
      const name = await this.deps.getDeviceName(id).catch(() => null)
      if (name !== null) {
        out.set(
          id,
          presentedDeviceName(name, id, this.deps.deviceIdentity?.(id), this.texts.language),
        )
      }
    }
    return out
  }

  /**
   * Whose delivery this target is, for a silence (D692 C4, planning#1557): the grouped close and
   * the taps ask it. A group answers with the people behind its members (`people`): its own owner
   * is never the person the send gate judges. Resolved through the same catalog read as a send. A
   * read that cannot answer is said as such (`known: false`), never as "unowned".
   */
  async snoozeOwnerOf(targetId: string): Promise<NcSnoozeOwnerRead> {
    try {
      const target = await this.resolveTarget(targetId)
      if (target === null) return { known: false, reason: 'target-not-found' }
      const owner = target.ownerUserId !== undefined ? { ownerUserId: target.ownerUserId } : {}
      if (target.kind !== NOTIFIER_GROUP_KIND) return { known: true, ...owner }
      const members = await Promise.all(
        (target.memberIds ?? []).map((id) => this.resolveTarget(id)),
      )
      const people = new Set<string>()
      for (const member of members) {
        if (member?.ownerUserId !== undefined) people.add(member.ownerUserId)
      }
      return { known: true, ...owner, people: [...people] }
    } catch (err) {
      return { known: false, reason: String(err) }
    }
  }

  /**
   * Whose phones a target rings, for a person's own stop (planning#1504): the owner, or each
   * member's owner. A member that cannot be read, or a group that lists none, is a phone nobody owns.
   */
  async stopRecipientsOf(targetId: string): Promise<NcStopRecipients> {
    try {
      const target = await this.resolveTarget(targetId)
      if (target === null) return { known: false, reason: 'target-not-found' }
      if (target.kind !== NOTIFIER_GROUP_KIND) return { known: true, owners: [target.ownerUserId] }
      const members = await Promise.all(
        (target.memberIds ?? []).map((id) => this.resolveTarget(id)),
      )
      return { known: true, owners: members.map((member) => member?.ownerUserId) }
    } catch (err) {
      return { known: false, reason: String(err) }
    }
  }

  // ── internals ───────────────────────────────────────────────────────

  private async resolveTarget(targetId: string): Promise<NcTargetRef | null> {
    const cached = this.cachedTarget(targetId)
    if (cached !== null) return cached
    // Miss or stale cache → one forced refresh before declaring the
    // target gone (a just-created target must not dead-letter its rows).
    let targets: readonly NcTargetRef[]
    try {
      targets = await this.deps.listTargets()
    } catch (err) {
      this.deps.logger.warn('target catalog refresh failed', { meta: { error: String(err) } })
      // Catalog unreachable is TRANSIENT — surface as unknown-but-retryable
      // by throwing (the outbox treats a thrown deliver as transient).
      throw err instanceof Error ? err : new Error(String(err))
    }
    // An EMPTY catalog is indistinguishable from a broken transport, so it is
    // NEVER evidence that a target was deleted. Treating the two as the same
    // answer is what turned a collection-cap routing gap into permanent loss:
    // every notification this engine ever produced dead-lettered as "target
    // not found" while the target sat healthy in the hub's catalog
    // (2026-07-30). Transient — and NOT cached, so a recovered transport is
    // picked up on the next attempt rather than after the TTL.
    if (targets.length === 0) {
      this.deps.logger.warn('target catalog came back EMPTY — treating as transient', {
        meta: { targetId },
      })
      throw new Error(`target catalog empty (transient) while resolving ${targetId}`)
    }
    this.adoptCatalog(targets)
    const found = targets.find((t) => t.id === targetId) ?? null
    const unreadable = this.deps.unreadableTargetHolders?.() ?? []
    if (found === null && unreadable.length > 0) {
      // Absent from a PARTIAL catalog is not absent: the holder that could not be read may own it.
      for (const holder of unreadable) {
        this.deps.logger.warn(
          'target not found while a holder is unreadable — treating as transient',
          {
            meta: { targetId, addonId: holder.addonId, error: holder.error },
          },
        )
      }
      throw new Error(
        `target ${targetId} not found in a partial catalog (transient): unreadable ${unreadable.map((u) => u.addonId).join(', ')}`,
      )
    }
    return found
  }

  /**
   * The cached catalog while it is FRESH (within the cache TTL), else `null`.
   * Never reads: a consumer that finds nothing simply waits for the delivery
   * path to refresh it.
   */
  catalogSnapshot(): NcTargetCatalogSnapshot | null {
    if (this.targetCache === null) return null
    if (this.now() - this.targetCacheAt > this.targetCacheTtlMs) return null
    return {
      generation: this.targetCacheGeneration,
      at: this.targetCacheAt,
      targets: [...this.targetCache.values()],
    }
  }

  private adoptCatalog(targets: readonly NcTargetRef[]): void {
    this.targetCache = new Map(targets.map((t) => [t.id, t]))
    this.lastKnownLimits.clear()
    this.lastKnownGroups.clear()
    for (const t of targets) {
      if (t.kind === NOTIFIER_GROUP_KIND) this.lastKnownGroups.add(t.id)
      if (t.maxConcurrent !== undefined) this.lastKnownLimits.set(t.id, t.maxConcurrent)
    }
    this.targetCacheAt = this.now()
    this.targetCacheGeneration += 1
  }

  /**
   * Load the catalog when it was never read (a fresh process), so the first drain applies each
   * target's `maxConcurrent` instead of running unlimited. A warm catalog is left alone (the
   * limits of the last read stand); an empty or unreachable one changes nothing and is retried
   * by the next drain.
   */
  async loadTargetLimits(): Promise<void> {
    if (this.targetCache !== null) return
    const targets = await this.deps.listTargets()
    if (targets.length === 0) return
    this.adoptCatalog(targets)
  }

  /** The in-flight bound of a target from the cached catalog; `null` = unlimited or unknown. */
  deliveryConcurrencyLimit(targetId: string): number | null {
    // The last catalog read stands even after the cache expires, so a limit never lapses to
    // "unlimited" just because the catalog is being refreshed.
    return this.lastKnownLimits.get(targetId) ?? null
  }

  /**
   * A group target is attempted once by the outbox and never retried: our retry overlapping a slow
   * first pass duplicated members. Answered from the last catalog read; unknown = not a group.
   */
  isSentOnceTarget(targetId: string): boolean {
    return this.lastKnownGroups.has(targetId)
  }

  private cachedTarget(targetId: string): NcTargetRef | null {
    if (this.targetCache === null) return null
    if (this.now() - this.targetCacheAt > this.targetCacheTtlMs) return null
    return this.targetCache.get(targetId) ?? null
  }

  /**
   * This delivery's buttons, or none.
   *
   * Never throws. A notification that arrives without its buttons is a
   * degraded notification; one that does not arrive because the token registry
   * hiccupped is a missed event. The failure is logged rather than swallowed —
   * a button the operator authored and never saw is exactly the silence this
   * repo keeps paying for.
   */
  /**
   * The `notificationTaps` base of a camera tap (D734). A failing read is
   * `null` — the tap then opens the hub viewer on the public endpoint — and is
   * logged, so a tap that lands somewhere other than the flagged address has a
   * line saying why.
   */
  private async resolveTapBase(): Promise<ViewerLinkBase | null> {
    const read = this.deps.tapBase
    if (read === undefined) return null
    try {
      return await read()
    } catch (err) {
      this.deps.logger.warn('notification tap address unreadable — tap uses the public endpoint', {
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return null
    }
  }

  /**
   * The live-view attachment of ONE delivery, or the reason it has none.
   *
   * It is a reference (`live/<dlv>`), never a grant: the phone opens the view with
   * its device credential and the delivery index decides whose it is (planning#1285). The
   * conditions are the kind's (`liveGrant`) and an owner; each miss is a named reason, logged
   * with the device, and never costs the notification.
   */
  private async liveGrantAttachment(
    entry: NcOutboxEntry,
    target: NcTargetRef,
  ): Promise<LiveGrantResult> {
    const wantsLive = this.wantsLive(entry, target)
    const wantsDevices = entry.payload.mediaDevices !== false
    if (!wantsLive && !wantsDevices) return { attachments: [] }
    if (target.memberIds !== undefined) return this.groupLiveGrants(entry, target)
    return this.referencesOf(entry, target)
  }

  /** The rule sends the live view, or this target opens on it (planning#1715). */
  private wantsLive(entry: NcOutboxEntry, target: NcTargetRef): boolean {
    if (entry.payload.mediaLive === true) return true
    const isCamera = (id: number): boolean => isCameraIdentity(this.deps.deviceIdentity?.(id))
    return bringsLiveToOpen({ entry, isCamera }, target)
  }

  /**
   * The exchange references ONE target gets: the live view when it is wanted, and the
   * linked devices unless the rule switched them off. Independent of each other.
   */
  private async referencesOf(entry: NcOutboxEntry, target: NcTargetRef): Promise<LiveGrantResult> {
    const live = this.wantsLive(entry, target)
      ? await this.liveGrantOf(entry, target)
      : ({ attachments: [] } satisfies LiveGrantResult)
    const controls = await this.controlsGrantOf(entry, target)
    return {
      attachments: [...live.attachments, ...controls],
      ...(live.omitted !== undefined ? { omitted: live.omitted } : {}),
    }
  }

  /**
   * The linked-devices reference of ONE target: `controls/<dlv>`, valid for the
   * delivery's lifetime. It registers the delivery (one registration per delivery: the index
   * merges a second one) so the exchange knows whose it is. A target that cannot show it
   * (kind, no owner) simply goes without; the kind miss is the norm and is not logged.
   */
  private async controlsGrantOf(
    entry: NcOutboxEntry,
    target: NcTargetRef,
  ): Promise<readonly NcNotificationAttachment[]> {
    if (entry.payload.mediaDevices === false) return []
    if (target.controlsGrant !== true) return []
    const tags = { deviceId: entry.deviceId }
    // A system event names no device (id 0): there is no linked set to open.
    if (!(entry.deviceId > 0)) {
      this.deps.logger.debug('notification goes without its controls reference', {
        tags,
        meta: { ruleId: entry.ruleId, targetId: target.id, reason: 'no-device' },
      })
      return []
    }
    if (target.ownerUserId === undefined) {
      this.deps.logger.info('notification goes without its controls reference', {
        tags,
        meta: { ruleId: entry.ruleId, targetId: target.id, reason: 'no-owner' },
      })
      return []
    }
    const index = this.deps.deliveryIndex
    if (index === undefined) {
      this.deps.logger.info('notification goes without its controls reference', {
        tags,
        meta: { ruleId: entry.ruleId, targetId: target.id, reason: 'no-delivery-index' },
      })
      return []
    }
    const hasLinked = this.deps.hasLinkedControls
    if (hasLinked !== undefined) {
      let linked = true
      try {
        linked = await withinMs(
          hasLinked(entry.deviceId),
          NC_CONTROLS_PRESENCE_TIMEOUT_MS,
          'controls presence read',
        )
      } catch (err) {
        // Unknown, never "none" (D49): the reference rides, and the miss is named.
        this.deps.logger.warn('controls presence unreadable — the reference rides', {
          tags,
          meta: {
            ruleId: entry.ruleId,
            targetId: target.id,
            reason: err instanceof WithinMsTimeout ? 'timeout' : 'read-failed',
            error: String(err),
          },
        })
      }
      if (!linked) {
        this.deps.logger.debug('notification goes without its controls reference', {
          tags,
          meta: { ruleId: entry.ruleId, targetId: target.id, reason: 'no-linked-controls' },
        })
        return []
      }
    }
    const ref = index.register({
      deliveryId: entry.id,
      ownerUserId: target.ownerUserId,
      cameraDeviceId: entry.deviceId,
      media: [],
    })
    const version = await this.controlsVersionOf(entry, target.ownerUserId)
    this.deps.logger.debug('notification carries a controls reference', {
      tags,
      meta: { ruleId: entry.ruleId, targetId: target.id, version },
    })
    return [
      {
        mediaType: 'controls-grant',
        url: controlsPathOf(ref, version === null ? undefined : version),
      },
    ]
  }

  /** The `#<version>` of a controls reference, or null (named in the log) when it cannot be read. */
  private async controlsVersionOf(
    entry: NcOutboxEntry,
    ownerUserId: string,
  ): Promise<string | null> {
    const read = this.deps.controlsVersion
    if (read === undefined) return null
    try {
      return await read(entry.deviceId, ownerUserId)
    } catch (err: unknown) {
      this.deps.logger.warn('controls version unreadable — the reference goes without one', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, error: err instanceof Error ? err.message : String(err) },
      })
      return null
    }
  }

  /**
   * A live view through a group (planning#1259): each member that can show one gets its OWN grant,
   * minted for that member's owner by the same per-target rule a direct send follows. The group
   * itself carries none; a member that cannot (kind, no owner, no endpoint) is named in the log
   * by that rule and the others are unaffected. The row reports a reason only when no member got one.
   */
  private async groupLiveGrants(
    entry: NcOutboxEntry,
    group: NcTargetRef,
  ): Promise<LiveGrantResult> {
    const memberAttachments: Record<string, readonly NcNotificationAttachment[]> = {}
    let firstOmitted: NcLiveOmittedReason | undefined
    for (const memberId of group.memberIds ?? []) {
      const skip = (reason: NcLiveOmittedReason, error?: string): void => {
        // A devices-only group asked for no live view, so it omitted none.
        if (!this.wantsLive(entry, group)) return
        this.deps.logger.info('notification goes without its live view', {
          tags: { deviceId: entry.deviceId },
          meta: {
            ruleId: entry.ruleId,
            groupId: group.id,
            targetId: memberId,
            reason,
            ...(error !== undefined ? { error } : {}),
          },
        })
        firstOmitted ??= reason
      }
      let member: NcTargetRef | null = null
      try {
        member = await this.resolveTarget(memberId)
      } catch (err) {
        skip('member-lookup-failed', String(err))
        continue
      }
      if (member === null) {
        skip('member-missing')
        continue
      }
      if (!member.enabled) {
        skip('member-disabled')
        continue
      }
      const live = await this.referencesOf(entry, member)
      if (live.attachments.length > 0) memberAttachments[member.id] = live.attachments
      else firstOmitted ??= live.omitted
    }
    if (Object.keys(memberAttachments).length > 0) return { attachments: [], memberAttachments }
    return { attachments: [], ...(firstOmitted !== undefined ? { omitted: firstOmitted } : {}) }
  }

  /** The live-view attachment ONE target gets: the kind, an owner, an endpoint, each a named miss. */
  private async liveGrantOf(entry: NcOutboxEntry, target: NcTargetRef): Promise<LiveGrantResult> {
    const omit = (reason: NcLiveOmittedReason, error?: string) => {
      this.deps.logger.info('notification goes without its live view', {
        tags: { deviceId: entry.deviceId },
        meta: {
          ruleId: entry.ruleId,
          targetId: target.id,
          reason,
          ...(error !== undefined ? { error } : {}),
        },
      })
      return { attachments: [], omitted: reason }
    }
    if (target.liveGrant !== true) return omit('kind-not-supported')
    if (target.ownerUserId === undefined) return omit('no-owner')
    const index = this.deps.deliveryIndex
    if (index === undefined) return omit('no-public-endpoint')
    const { usersWhoSeeDevice } = this.deps
    const live = await liveCamerasOf(
      {
        logger: this.deps.logger,
        most: this.cameraPictures().liveCamerasMax,
        nameOf: (id) => this.deps.getDeviceName(id),
        isCamera: (id) => {
          const identity = this.deps.deviceIdentity?.(id)
          return identity === undefined ? undefined : isCameraIdentity(identity)
        },
        ...(usersWhoSeeDevice === undefined ? {} : { usersWhoSeeDevice }),
      },
      entry,
      { targetId: target.id, ownerUserId: target.ownerUserId },
    )
    if (!live.ok) return omit(live.omitted)
    // No grant is minted: the push names the camera and the delivery, and the phone opens the
    // view with its device credential (`live-exchange-plane.ts`). The index says whose it is.
    const ref = index.register({
      deliveryId: entry.id,
      ownerUserId: target.ownerUserId,
      cameraDeviceId: entry.deviceId,
      // An unread list is not kept: the owner's other phone may have been offered the real one.
      ...(live.unread === true
        ? {}
        : { liveCameras: { [target.ownerUserId]: live.cameras.map((c) => c.deviceId) } }),
      media: [],
      ...(entry.payload.mediaLiveTransport !== undefined
        ? { liveTransport: entry.payload.mediaLiveTransport }
        : {}),
      ...(entry.payload.mediaLiveProfile !== undefined
        ? { liveProfile: entry.payload.mediaLiveProfile }
        : {}),
    })
    this.deps.logger.info('notification carries a live view reference', {
      tags: { deviceId: entry.deviceId },
      meta: { ruleId: entry.ruleId, targetId: target.id, cameras: live.cameras.length },
    })
    return {
      attachments: live.cameras.map((camera, i) => ({
        mediaType: 'live-grant',
        url: livePathOf(ref, i + 1),
        ...(camera.name === undefined ? {} : { name: camera.name }),
      })),
    }
  }

  /**
   * Who gets the debug still of a flagged send. Null: the row is not flagged, or every recipient is
   * an app (the app draws its own bar over the rule's media).
   */
  private async debugStillPlan(
    entry: NcOutboxEntry,
    target: NcTargetRef,
  ): Promise<NcDebugStillPlan | null> {
    if (entry.payload.targetSettings?.debugTools !== true) return null
    if (target.memberIds === undefined) {
      const place = debugStillPlace(target)
      return place === null ? null : { row: await this.debugStillRow(entry, target), place }
    }
    const places = new Map<string, DebugStillPlace>()
    for (const memberId of target.memberIds) {
      let member: NcTargetRef | null = null
      try {
        member = await this.resolveTarget(memberId)
      } catch (err) {
        this.deps.logger.info('debug still left out: the member could not be read', {
          tags: { deviceId: entry.deviceId },
          meta: {
            ruleId: entry.ruleId,
            groupId: target.id,
            targetId: memberId,
            error: String(err),
          },
        })
        continue
      }
      if (member === null || !member.enabled) continue
      const place = debugStillPlace(member)
      if (place !== null) places.set(member.id, place)
    }
    return places.size === 0
      ? null
      : { row: await this.debugStillRow(entry, target), place: places }
  }

  /**
   * The row the debug still is rendered from: the scene with every box, every zone of the camera
   * and the subject's path, and no gif, clip or attachment choice of the target.
   */
  private async debugStillRow(entry: NcOutboxEntry, target: NcTargetRef): Promise<NcOutboxEntry> {
    // An occupancy change is about the one zone its rule counts.
    const watched = entry.payload.subject.occupancy?.debug?.zoneId
    let zoneIds: readonly string[] = watched === undefined ? [] : [watched]
    try {
      if (watched === undefined)
        zoneIds = (await this.deps.getZones?.(entry.deviceId))?.map((z) => z.id) ?? []
    } catch (err) {
      this.deps.logger.warn('review zones read failed — the picture draws no zones', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, targetId: target.id, error: String(err) },
      })
    }
    const { attachment: _beaten, ...flagOnly } = entry.payload.targetSettings ?? {}
    return {
      ...entry,
      payload: {
        ...entry.payload,
        media: entry.payload.media === 'none' ? 'best' : entry.payload.media,
        mediaImage: 'scene-boxes',
        mediaShowTriggerZone: true,
        mediaShowSubjectPath: true,
        matchedZoneIds: [...zoneIds],
        mediaGif: false,
        mediaClip: false,
        mediaAudio: false,
        targetSettings: flagOnly,
      },
    }
  }

  /**
   * The debug still of a send that also carries the rule's own media, published like it. Rendered
   * from the SAME frame as the rule's picture when there is one, so both show one instant. Null when
   * it could not be drawn: the notification goes with what the rule asked for, and a line says why.
   */
  private async debugStillBeside(
    row: NcOutboxEntry,
    target: NcTargetRef,
    resolved: NcResolvedAttachments,
  ): Promise<NcDebugStill | null> {
    const without = (reason: string): null => {
      this.deps.logger.info('notification goes without its debug still', {
        tags: { deviceId: row.deviceId },
        meta: { ruleId: row.ruleId, targetId: target.id, eventId: row.recordId, reason },
      })
      return null
    }
    let still: NcResolvedAttachment | null
    try {
      still = await this.renderDebugStill(row, resolved)
    } catch (err) {
      return without(String(err))
    }
    if (still === null) return without('no-frame')
    const rulePicture = resolved.attachments.some((a) => a.mediaType === 'image')
    if (rulePicture && isUndrawn(still.fallback)) return without(still.fallback ?? 'undrawn')
    const published = await this.withArtifactUrls(row, target, [
      {
        mediaType: still.mediaType,
        bytes: still.bytes,
        mime: still.mime,
        // Never the rule picture's name: an upload that repeats one shows the first twice.
        name: 'debug.jpg',
      },
    ])
    const attachment = published.attachments[0]
    if (attachment === undefined) return without('not-published')
    return {
      attachment,
      artifactIds: published.artifactIds,
      attachmentRecords: published.attachmentRecords,
      ...(still.reviewSource !== undefined ? { source: still.reviewSource } : {}),
    }
  }

  private async renderDebugStill(
    row: NcOutboxEntry,
    resolved: NcResolvedAttachments,
  ): Promise<NcResolvedAttachment | null> {
    const source = resolved.reviewSource
    // A delivered parcel has its own frame search (the clip ring), which only a drawn mode asks for.
    if (source !== undefined && !isDeliveredParcel(row.payload.subject)) {
      const image = await this.imageStage.notificationImage({
        entry: row,
        source,
        camera: primaryImageCamera(row.payload),
        withSubject: true,
        locale: this.texts.language,
      })
      return image === null ? null : stillOf(image, source)
    }
    const startedAt = this.now()
    const first = await this.resolveAttachment(row, canStillGainMedia(row) ? 'trigger-only' : 'any')
    if (first !== null) return first
    // A rule with a picture already spent the wait; one without never looked.
    if (resolved.stillWaited) return this.resolveAttachment(row, 'any')
    return (await this.waitForStill(row, startedAt)).still
  }

  /** What a target with `debugTools` is told of an occupancy change (planning#1627), else nothing. */
  private async occupancyDebugOf(
    entry: NcOutboxEntry,
    built: NcBuiltNotification,
    narration: NcRuleAiOutcome | null,
    verdict: NcOutboxConfirmVerdict | null,
  ): Promise<readonly OccupancyDebugRow[]> {
    const { occupancy, className } = entry.payload.subject
    if (occupancy?.debug === undefined || entry.payload.targetSettings?.debugTools !== true)
      return []
    const { confirm } = entry.payload
    const boxes = await this.occupancyBoxesOf(entry, occupancy, built.reviewSource?.timestamp)
    return occupancyDebugRows(this.texts, {
      occupancy,
      ...(boxes === undefined ? {} : { boxes }),
      checks: [
        ...(narration === null
          ? []
          : [
              {
                question: narration.question,
                model: narration.model,
                agreed: narration.agreed,
                seen: narration.observedCount,
                reason: narration.explanation ?? narration.reason,
              },
            ]),
        ...(verdict === null || confirm === undefined
          ? []
          : [
              {
                question: confirmQuestion({ className, confirm }),
                model: verdict.model,
                ...(verdict.failOpen === undefined ? { agreed: true } : {}),
                seen: verdict.count,
                reason: verdict.reason,
              },
            ]),
      ],
    })
  }

  /** The boxes counted, at the instant of the picture; `undefined` when they cannot be read. */
  private async occupancyBoxesOf(
    entry: NcOutboxEntry,
    occupancy: NcOutboxOccupancySubject,
    pictureAt: number | undefined,
  ): Promise<OccupancyBoxes | undefined> {
    if (pictureAt === undefined || this.deps.getTracksAt === undefined) return undefined
    try {
      const tracks = await this.deps.getTracksAt(
        entry.deviceId,
        pictureAt,
        REVIEW_SET_BOX_TOLERANCE_MS,
      )
      return occupancyBoxesAt(occupancy, tracks)
    } catch (err) {
      this.deps.logger.warn('occupancy debug: the boxes counted could not be read', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, eventId: entry.recordId, error: String(err) },
      })
      return undefined
    }
  }

  /**
   * The review set of a flagged row, frozen once per send and only when an app delivery is about
   * to register (planning#1499): the confirm gate has passed and a recipient will hold the id.
   */
  private async reviewSetOf(
    entry: NcOutboxEntry,
    built: NcBuiltNotification,
  ): Promise<ReviewSetRow | undefined> {
    if (entry.payload.targetSettings?.debugTools !== true) return undefined
    const source = await this.reviewSourceOf(entry, built)
    const camera = primaryImageCamera(entry.payload)
    const kept = await freezeReviewSet(
      {
        logger: this.deps.logger,
        ...(this.deps.reviewSets !== undefined ? { reviewSets: this.deps.reviewSets } : {}),
        ...(this.deps.getTracksAt !== undefined ? { getTracksAt: this.deps.getTracksAt } : {}),
        ...(this.deps.getZones !== undefined ? { getZones: this.deps.getZones } : {}),
        ...(this.deps.getSubjectTrail !== undefined
          ? { getSubjectTrail: this.deps.getSubjectTrail }
          : {}),
        now: this.now,
      },
      {
        entry,
        source,
        cameraDeviceId: camera === 'composite' ? null : camera,
      },
    )
    return kept ?? undefined
  }

  /** The content of a row, frozen (never judged here) when an app delivery is about to register (planning#1502). */
  private contentOf(entry: NcOutboxEntry): Promise<string | undefined> {
    if (
      entry.payload.content !== undefined &&
      raiseOf(entry) === undefined &&
      bodyOverContent(this.texts, entry, bodyKeyFor(this.texts, entry)) === 'mixed'
    ) {
      this.deps.logger.info('notification sent without its drawing: its text says the list too', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, targetId: entry.targetId, eventId: entry.recordId },
      })
      return Promise.resolve(undefined)
    }
    return freezeNotificationContent(
      {
        logger: this.deps.logger,
        ...(this.deps.contents !== undefined ? { contents: this.deps.contents } : {}),
        now: this.now,
      },
      entry,
    ).then((id) => id ?? undefined)
  }

  /**
   * An app delivery names its media by delivery id (planning#1285 S3): see `app-delivery.ts`.
   * A group does it per member: each app member is registered with its OWN owner and handed the
   * list that names the media by path (live reference included); a member of another kind keeps
   * the group's attachments, or the list with its debug still.
   */
  private async byDeliveryId(
    entry: NcOutboxEntry,
    target: NcTargetRef,
    notification: NcNotificationInput,
    reviewSetOf: () => Promise<string | undefined>,
    contentOf: () => Promise<string | undefined> = () => Promise.resolve(undefined),
  ): Promise<NcNotificationInput> {
    const index = this.deps.deliveryIndex
    if (index === undefined) {
      // No index, no delivery to read a content by: say so, the row held one (D391).
      if (entry.payload.content !== undefined) {
        this.deps.logger.warn('notification content refused: the push goes with title and text', {
          tags: { deviceId: entry.deviceId },
          meta: {
            reason: 'no-delivery-index',
            ruleId: entry.ruleId,
            targetId: entry.targetId,
            eventId: entry.recordId,
          },
        })
      }
      return notification
    }
    const leftOut = (targetId: string) => (kind: string) =>
      this.deps.logger.info('app delivery media left out: it has no artifact on the shelf', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, targetId, kind },
      })
    if (target.memberIds !== undefined) {
      const { memberAttachments: own, ...groupNotification } = notification
      const memberAttachments: Record<string, readonly NcNotificationAttachment[]> = {
        ...own,
      }
      for (const memberId of target.memberIds) {
        let member: NcTargetRef | null = null
        try {
          member = await this.resolveTarget(memberId)
        } catch (err) {
          this.deps.logger.info('app delivery media left out: the member could not be read', {
            tags: { deviceId: entry.deviceId },
            meta: {
              ruleId: entry.ruleId,
              groupId: target.id,
              targetId: memberId,
              error: String(err),
            },
          })
          continue
        }
        if (member === null || !member.enabled) continue
        if (member.liveGrant !== true || member.ownerUserId === undefined) continue
        const list = memberListOf(own?.[member.id], groupNotification.attachments)
        const named = nameMediaByDelivery({
          deliveryId: entry.id,
          ownerUserId: member.ownerUserId,
          cameraDeviceId: entry.deviceId,
          ...reviewField(await reviewSetOf()),
          ...askingContentField(entry, await contentOf()),
          notification: { ...groupNotification, attachments: list.media },
          index,
          onLeftOut: leftOut(member.id),
        })
        memberAttachments[member.id] = this.appEntries(entry, member.id, [
          ...(named.attachments ?? []),
          ...list.references,
        ])
      }
      // A group is sent no choice button, so only a question makes its push wait.
      if (asks(entry)) {
        await storedBeforeSend(entry, index, this.deps.logger, this.askIndexWriteWaitMs)
      }
      return { ...notification, memberAttachments }
    }
    if (target.liveGrant !== true || target.ownerUserId === undefined) return notification
    const named = nameMediaByDelivery({
      deliveryId: entry.id,
      ownerUserId: target.ownerUserId,
      cameraDeviceId: entry.deviceId,
      ...reviewField(await reviewSetOf()),
      ...askingContentField(entry, await contentOf()),
      // A person's own delivery of a row that offers choices: the tap is answered on it.
      ...(offersChoices(entry) ? { asks: true } : {}),
      notification,
      index,
      onLeftOut: leftOut(target.id),
    })
    if (asks(entry) || offersChoices(entry)) {
      await storedBeforeSend(entry, index, this.deps.logger, this.askIndexWriteWaitMs)
    }
    return named.attachments === undefined
      ? named
      : { ...named, attachments: this.appEntries(entry, target.id, named.attachments) }
  }

  /** The entries an app notification may carry; what it gave up is said on the device. */
  private appEntries(
    entry: NcOutboxEntry,
    targetId: string,
    entries: readonly NcNotificationAttachment[],
  ): readonly NcNotificationAttachment[] {
    const capped = cappedAppEntries(entries)
    const { liveDropped, picturesDropped } = capped
    if (liveDropped + picturesDropped > 0) {
      this.deps.logger.info('app notification cut to the entries a push may carry', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, targetId, liveDropped, picturesDropped },
      })
    }
    return capped.entries
  }

  private async mintActions(
    entry: NcOutboxEntry,
    target: NcTargetRef,
  ): Promise<readonly NotificationAction[]> {
    if (this.deps.buildActions === undefined) return []
    try {
      return await this.deps.buildActions({
        ruleId: entry.ruleId,
        ruleName: entry.payload.ruleName,
        deviceId: entry.deviceId,
        targetId: target.id,
        ...(target.ownerUserId !== undefined ? { ownerUserId: target.ownerUserId } : {}),
        ...(target.discardsUnlock === true ? { discardsUnlock: true } : {}),
        ...(entry.payload.subject.className !== undefined
          ? { className: entry.payload.subject.className }
          : {}),
        ...(entry.payload.subject.systemEvent !== undefined
          ? { systemEvent: entry.payload.subject.systemEvent }
          : {}),
      })
    } catch (err) {
      this.deps.logger.warn('notification buttons could not be minted — sending without them', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, targetId: target.id, error: String(err) },
      })
      return []
    }
  }

  /**
   * One text, resolved in the order the operator expects: HIS template, then
   * the catalog, then the sentence the row was FROZEN with.
   *
   * The last step is the additive read that makes this change safe to deploy
   * (the `artifacts`/`artifact` precedent). A system-event row enqueued before
   * this deploy carries a title and a body and no key; a row enqueued after
   * carries a key and the params to fill it. Both are in SQLite at the same
   * time, one of them possibly for days behind an unreachable target, and
   * neither may render blank. A key that resolves wins — so re-wording the
   * catalog reaches an old row too — and a key nothing carries falls back to
   * the words the row was born with rather than to nothing.
   */
  private renderText(input: NcRowTextInput): string {
    return renderRowText(this.texts, input)
  }

  /** Rules already warned about a deprecated variable in this process — once each. */
  private readonly deprecatedVarWarned = new Set<string>()
  private readonly cycleSummaryWarned = new Set<string>()

  /**
   * A rule template written by an older client may still say `{{camera}}`. It
   * renders (the alias), and the rule is named once so the operator can edit it.
   */
  /**
   * The second pass over the rule's authored title/body (D1021): device value
   * templates become text on the hub. A value that printed `—` is logged with
   * its reason; a refused render drops that text to the catalog sentence and is
   * logged — the notification is never lost to a template.
   */
  private async withDeviceTemplates(entry: NcOutboxEntry): Promise<NcOutboxEntry> {
    const template = entry.payload.template
    if (template === undefined) return entry
    const [title, body] = await renderAuthoredDeviceTemplates(
      [template.title, template.body],
      this.deps.renderDeviceTemplates,
    )
    if (title === undefined || body === undefined) return entry
    for (const [field, pass] of [
      ['title', title],
      ['body', body],
    ] as const) {
      if (pass.refused !== undefined) {
        this.deps.logger.warn(
          'rule device template not rendered — the catalog sentence is sent instead',
          {
            tags: { deviceId: entry.deviceId, ruleId: entry.ruleId },
            meta: { field, reason: pass.refused },
          },
        )
      } else if (pass.notes.length > 0) {
        this.deps.logger.info('rule device template printed — for some values', {
          tags: { deviceId: entry.deviceId, ruleId: entry.ruleId },
          meta: { field, unknown: pass.notes },
        })
      }
    }
    if (title.template === template.title && body.template === template.body) return entry
    return {
      ...entry,
      payload: {
        ...entry.payload,
        template: {
          ...template,
          title: title.template,
          body: body.template,
        },
      },
    }
  }

  private warnDeprecatedVars(entry: NcOutboxEntry): void {
    if (this.deprecatedVarWarned.has(entry.ruleId)) return
    const template = entry.payload.template
    const used = [
      ...new Set([
        ...deprecatedPlaceholders(template?.title),
        ...deprecatedPlaceholders(template?.body),
      ]),
    ]
    if (used.length === 0) return
    this.deprecatedVarWarned.add(entry.ruleId)
    this.deps.logger.warn(
      'rule template uses a renamed variable — it still renders, edit it to the new name',
      { tags: { ruleId: entry.ruleId }, meta: { variables: used, replacement: 'device' } },
    )
  }

  /**
   * A FINISHED-cycle row whose own template places none of the four cycle
   * variables delivers no run summary (D391: accepted, produced less). Said
   * once per rule; the operator's text is never touched.
   */
  private warnCycleSummaryDropped(entry: NcOutboxEntry): void {
    const deviceId = entry.payload.subject.applianceCycle?.deviceId
    const template = entry.payload.template
    if (deviceId === undefined || template === undefined) return
    if (this.cycleSummaryWarned.has(entry.ruleId)) return
    const used = new Set([
      ...templatePlaceholders(template.title ?? ''),
      ...templatePlaceholders(template.body ?? ''),
    ])
    if (CYCLE_SUMMARY_VARS.some((name) => used.has(name))) return
    this.cycleSummaryWarned.add(entry.ruleId)
    this.deps.logger.warn(
      'appliance cycle finished but the rule template places no run summary — the message carries no duration or energy',
      {
        tags: { deviceId, ruleId: entry.ruleId },
        meta: { placeholders: [...CYCLE_SUMMARY_VARS] },
      },
    )
  }

  /**
   * The facts of a finished appliance cycle; unknown on every other row and on
   * any failure (a part that cannot be read is omitted, never a blocked send).
   */
  private async applianceCycleFacts(entry: NcOutboxEntry): Promise<NcApplianceCycleFacts> {
    const subject = entry.payload.subject
    const resolve = this.deps.resolveApplianceCycleFacts
    const deviceId = subject.applianceCycle?.deviceId
    if (resolve === undefined || deviceId === undefined) return NC_UNKNOWN_CYCLE_FACTS
    try {
      const facts = await resolve({ deviceId, finishedAtMs: subject.timestamp })
      if (facts.durationMs === null || facts.energyKwh === null) {
        this.deps.logger.debug('appliance cycle part omitted — unknown', {
          tags: { deviceId },
          meta: {
            duration: facts.durationMs === null ? 'unknown' : 'known',
            energy: facts.energyKwh === null ? 'unknown' : 'known',
          },
        })
      }
      return facts
    } catch (err) {
      this.deps.logger.debug('appliance cycle facts failed — parts omitted', {
        tags: { deviceId },
        meta: { error: err instanceof Error ? err.message : String(err) },
      })
      return NC_UNKNOWN_CYCLE_FACTS
    }
  }

  /**
   * The words of one row, title and body, in the recipient's language. The one
   * recipe both a delivery and a row folded into a group summary are worded by,
   * with no side effect beyond name lookups (no media, no minted buttons).
   */
  private async rowTexts(
    authored: NcOutboxEntry,
    cycleFacts: NcApplianceCycleFacts,
  ): Promise<NcRowTexts> {
    const entry = await this.withDeviceTemplates(authored)
    const subject = entry.payload.subject
    const systemEvent = subject.systemEvent
    // `{{device}}`, `{{deviceName}}`, the built notification and the AI input all
    // carry the BARE name; only `{{deviceLabel}}` adds the translated type.
    await this.deps.ensureDeviceNames?.()
    const deviceName = await notificationDeviceName(
      entry,
      this.deps.getDeviceName,
      this.texts.language,
      (id) => this.deps.deviceIdentity?.(id)?.name.trim() || undefined,
    )
    const displayDeviceId = systemEvent?.deviceId ?? subject.deviceId
    const deviceLabel = presentedDeviceName(
      deviceName,
      displayDeviceId,
      this.deps.deviceIdentity?.(displayDeviceId),
      this.texts.language,
    )
    // Zone IDs are what the conditions match on; names are what a human reads.
    // A system event has no zones of its own — except the COMBINED alarm row,
    // whose body IS the triggering rule's detection line and therefore ends in
    // "in gate" exactly as that rule's own notification would have.
    const alarmSource = systemEvent?.alarmSource
    const zoneLabels =
      systemEvent === undefined
        ? await resolveZoneLabels(this.deps.getZoneNames, subject.deviceId, subject.zones)
        : alarmSource?.zones !== undefined && alarmSource.zones.length > 0
          ? await resolveZoneLabels(this.deps.getZoneNames, alarmSource.deviceId, alarmSource.zones)
          : []
    const vars = buildTemplateVars(
      this.texts,
      entry,
      deviceName,
      zoneLabels,
      undefined,
      cycleFacts,
      deviceLabel,
      this.now(),
    )
    // The count a system sentence pluralises on, frozen at intake — "3 cameras
    // armed" is one row's fact, and re-counting anything at delivery would let
    // a row held overnight report this morning's number.
    const systemCount = systemEvent?.textCount !== undefined ? { count: systemEvent.textCount } : {}
    const title = renderRowTitle(this.texts, entry, vars)
    // Does the operator's own template PLACE the model's sentence? Asked of the
    // rule's template only — a catalog key names no `{{ai}}`, and one that did
    // would be the catalog deciding a rule's layout.
    const authoredBody = entry.payload.template?.body
    const templateNamesAi =
      authoredBody !== undefined && templatePlaceholders(authoredBody).includes('ai')
    /**
     * The body, for a given AI sentence — `''` when there is none, which is
     * every row today and every row whose model said nothing.
     *
     * A closure and not a second render path: the sentence only exists AFTER
     * the picture has been resolved and shown to a model, so the body is either
     * built twice from one recipe or built once from two. One recipe.
     */
    const renderBody = (aiText: string): string => {
      const worded = this.renderText({
        template: authoredBody,
        key: bodyKeyFor(this.texts, entry),
        vars: { ...vars, ai: aiText },
        ...systemCount,
        ...(systemEvent?.body !== undefined ? { frozen: systemEvent.body } : {}),
      })
      const rendered =
        systemEvent === undefined
          ? worded
          : withNotAnswering({
              texts: this.texts,
              body: worded,
              kind: systemEvent.kind,
              devices: systemEvent.notAnswering,
              atMs: subject.timestamp,
            })
      // THE TEST MARKER, in the body and only in the body.
      //
      // A test notification is byte-for-byte an ordinary one — that is what
      // makes it worth sending — and the operator on the receiving end has no
      // way to tell it from the real thing. Which is fine at 15:00 when they
      // pressed the button, and is an alarm they act on at 03:00 when somebody
      // else did. The marker is a catalog key like every other word here, so it
      // is translated and re-wordable; the TITLE is left alone because a
      // notifier's title is what a lock screen truncates to, and the rule's own
      // words must survive there. Absent `synthetic` = an ordinary row,
      // unchanged byte for byte.
      const marked =
        entry.payload.synthetic === true
          ? // `frozen` is the un-marked body: a catalog that cannot resolve the
            // key must cost the marker, never the notification.
            this.renderText({ key: 'test.prefix', vars: { body: rendered }, frozen: rendered })
          : rendered
      // Capitalise the first letter of the finished body only — catalogs and
      // placeholders stay lowercase. After AI append so a leading AI line
      // (empty detection body) still gets the lift.
      return ncSentenceCaseBody(composeRuleAiBody({ aiText, body: marked, templateNamesAi }))
    }
    const body = renderBody('')
    return {
      entry,
      subject,
      systemEvent,
      deviceName,
      occupancyPlace: occupancyPlaceOf(entry, deviceName, zoneLabels),
      title,
      body,
      renderBody,
    }
  }

  /** The title and body a folded member row would have been sent with. */
  async renderMemberTexts(
    entry: NcOutboxEntry,
  ): Promise<{ readonly title: string; readonly body: string }> {
    const { title, body } = await this.rowTexts(entry, NC_UNKNOWN_CYCLE_FACTS)
    return { title, body }
  }

  /**
   * Builds the notification AND returns the artefact ids its media resolve
   * indexed — see {@link withArtifactUrls}. A tuple rather than a field on
   * `NcNotificationInput`: the ids are internal (outbox provenance), never
   * part of what `notification-output` sends to a backend.
   */
  private async buildNotification(
    authored: NcOutboxEntry,
    target: NcTargetRef,
    cycleFacts: NcApplianceCycleFacts,
    /** The row of a debug still wanted BESIDE this notification's own media. */
    debugRow?: NcOutboxEntry,
    pictures?: NcRecipientPictures,
    footage?: NcFootagePlan,
    deadline: NcPushDeadline | null = null,
  ): Promise<NcBuiltNotification> {
    // An addon's own words (planning#1504) are sent as they are: no template pass, no catalog key.
    const raise = raiseOf(authored)
    if (raise !== undefined) return this.buildRaised(authored, raise, target)
    const texts = await this.rowTexts(authored, cycleFacts)
    const { entry, subject, systemEvent, deviceName, occupancyPlace, title, body, renderBody } =
      texts
    this.warnDeprecatedVars(entry)
    this.warnCycleSummaryDropped(entry)
    const resolved = await this.byDeadline(entry, {
      work: this.resolveAttachments(
        entry,
        pictures?.alarmTiles,
        footage === undefined ? undefined : NO_FOOTAGE,
      ),
      until: deadline?.pictureAt,
      what: 'its picture',
      otherwise: () => NO_PICTURE_IN_TIME,
    })
    const pictured = await this.byDeadline(entry, {
      work: this.withArtifactUrls(entry, target, resolved.attachments),
      until: deadline?.storedAt,
      what: 'the store of its picture',
      otherwise: () => bytesAlone(resolved.attachments),
    })
    const promised =
      footage === undefined || footage.split.waits || !asksForPending(footage)
        ? null
        : await footage.job.reserved(NC_RESERVE_WAIT_MS)
    const posterArtifactId = pictured.attachments.find((a) => a.mediaType === 'image')?.artifactId
    const files =
      footage?.split.waits === true
        ? await this.fileFootage(entry, target, footage.job, posterArtifactId)
        : NO_FOOTAGE_FILES
    const resolvedMedia = {
      attachments: withFootage(pictured.attachments, [
        ...files.media,
        ...(footage === undefined ? [] : pendingOfTarget(footage, promised, target)),
      ]),
      artifactIds: [...pictured.artifactIds, ...files.artifactIds],
      attachmentRecords: [...pictured.attachmentRecords, ...files.attachments],
    }
    const debugStill =
      debugRow === undefined ? null : await this.debugStillBeside(debugRow, target, resolved)
    const reviewSource = resolved.reviewSource ?? debugStill?.source
    const single =
      pictures?.singles === undefined
        ? null
        : await this.byDeadline(entry, {
            work: this.singlePicture(pictures.singles, target),
            until: deadline?.storedAt,
            what: 'the one picture of some members',
            otherwise: () => null,
          })
    const live = await this.liveGrantAttachment(entry, target)
    // The live entry follows the media: a phone's extension shows the FIRST media entry.
    const attachments: readonly NcNotificationAttachment[] = [
      ...resolvedMedia.attachments,
      ...this.frozenArtifactAttachments(entry),
      ...live.attachments,
    ]
    const ownLists = joinedMemberLists(
      singlePictureLists(single, attachments),
      live.memberAttachments,
    )
    const memberAttachments =
      footage === undefined || target.memberIds === undefined
        ? ownLists
        : footageMemberLists({
            split: footage.split,
            phones: footage.phones,
            promised,
            files,
            lists: ownLists,
            group: attachments,
          })
    const params = pickParams(entry.payload.params)
    const delivery = resolveDeliveryParams(target.deliveryParams, entry.payload.params)
    // Default tap target: the camera AT the event instant (operator decision,
    // 2026-08-18 — D1 of the click-actions design), or — for a SYSTEM event —
    // the admin page where the operator can act on it (2026-08-30, see
    // `system-event-tap-url.ts`). An authored clickUrl in the rule's params
    // always wins; an unknown camera and a kind with no action get none.
    // Best-effort: a ladder that cannot answer costs the tap, never the
    // notification. The ids come off the FROZEN subject, so a row delivered
    // days late still names the device and node the event was about.
    const publicUrlBase = this.deps.publicUrlBase
    const tapUrl =
      params.clickUrl === undefined && publicUrlBase !== undefined
        ? defaultTapUrl({
            deviceId: systemEvent !== undefined ? 0 : subject.deviceId,
            timestampMs: subject.timestamp,
            publicBaseUrl: await publicUrlBase().catch(() => null),
            // Admin destinations never take the app form — only a camera tap
            // asks which address the operator chose for taps (D709, D734).
            tap: systemEvent === undefined ? await this.resolveTapBase() : null,
            ...(systemEvent !== undefined
              ? {
                  systemEvent: {
                    kind: systemEvent.kind,
                    ...(systemEvent.deviceId !== undefined
                      ? { deviceId: systemEvent.deviceId }
                      : {}),
                    ...(systemEvent.deviceType !== undefined
                      ? { deviceType: systemEvent.deviceType }
                      : {}),
                    ...(systemEvent.nodeId !== undefined ? { nodeId: systemEvent.nodeId } : {}),
                    ...summarySectionOf(systemEvent.data),
                  },
                }
              : {}),
          })
        : null
    // Per DELIVERY: each target's buttons carry their own single-use token, so
    // one person tapping cannot leave another person's button already spent.
    // Best-effort — a mint that fails costs the buttons, never the
    // notification about the event.
    const minted = await this.mintActions(entry, target)
    const linkOnly = target.maxActions === 0
    const actions = linkOnly ? minted.filter((a) => a.id !== ALERT_OPEN_BUTTON_ID) : minted
    // A target with NO buttons cannot show the alert's open-link as one, so the
    // tap itself opens it — unless the rule authored its own `clickUrl`, which
    // always wins. The alert's action replaces the default admin tap: it is
    // where THIS alert is acted on.
    const alertOpenUrl = linkOnly
      ? minted.find((a) => a.id === ALERT_OPEN_BUTTON_ID)?.url
      : undefined
    const clickUrl =
      params.clickUrl === undefined && alertOpenUrl !== undefined ? alertOpenUrl : tapUrl
    if (clickUrl === null && params.clickUrl === undefined) {
      // A tap that came out empty says why (D391): it is the same blind spot
      // as a branch that drops work silently.
      this.deps.logger.debug('notification has no tap link', {
        tags: { deviceId: subject.deviceId },
        meta: {
          ruleId: entry.ruleId,
          reason: tapAbsenceReason(publicUrlBase !== undefined, systemEvent !== undefined),
        },
      })
    }
    // The open button's destination (planning#1441): one pure decision, beside the tap. An authored
    // or alert-supplied link wins; a system event opens the admin page its tap names, as the hub
    // built it (an absolute link on the public endpoint); a detection opens the camera at the event
    // instant. The destination is the primary camera, exactly as `tap` is today: summary,
    // timelapse and digest deliveries carry `tap` only. A link that is not http(s) gives no `open`
    // and `tap` is untouched.
    const authoredUrl =
      typeof params.clickUrl === 'string' ? params.clickUrl : (alertOpenUrl ?? undefined)
    const open = decideOpenTarget({
      ...(authoredUrl !== undefined ? { authoredUrl } : {}),
      subject:
        systemEvent !== undefined
          ? tapUrl === null
            ? { kind: 'none' }
            : { kind: 'admin-page', url: tapUrl }
          : { kind: 'camera', deviceId: subject.deviceId, atMs: subject.timestamp },
    })
    const deviceOfLink = systemEvent !== undefined ? systemEvent.deviceId : subject.deviceId
    const linkOffered = authoredUrl ?? (systemEvent !== undefined ? tapUrl : null)
    if (open === undefined && linkOffered !== null && linkOffered !== undefined) {
      this.deps.logger.debug('open target dropped: the link is not an http(s) link', {
        ...(deviceOfLink !== undefined ? { tags: { deviceId: deviceOfLink } } : {}),
        meta: { ruleId: entry.ruleId, link: linkWithoutQuery(linkOffered) },
      })
    }
    const notification: NcNotificationInput = {
      body,
      title,
      ...(bodyOverContent(this.texts, entry, bodyKeyFor(this.texts, entry)) === 'list'
        ? closedField(entry, title)
        : {}),
      priority: priorityOf(entry),
      ...params,
      ...frontFields(entry),
      ...(delivery !== undefined ? { delivery } : {}),
      ...(clickUrl !== null && clickUrl !== undefined ? { clickUrl } : {}),
      ...(open !== undefined ? { open } : {}),
      ...(this.deps.categoryOf !== undefined ? { category: this.deps.categoryOf(entry) } : {}),
      // No row carries a push tag (D686, D692): a notifier is one-shot.
      ...(systemEvent !== undefined
        ? systemEvent.deviceId !== undefined
          ? { deviceId: systemEvent.deviceId }
          : {}
        : { deviceId: subject.deviceId }),
      ...(subject.eventId !== undefined ? { eventId: subject.eventId } : {}),
      metadata: {
        ...(systemEvent !== undefined
          ? {
              systemEventKind: systemEvent.kind,
              subject: systemEvent.subject,
              ...systemEvent.data,
            }
          : {}),
        ...contentMetadataOf(entry),
      },
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(Object.keys(memberAttachments).length > 0 ? { memberAttachments } : {}),
      ...(actions.length > 0 ? { actions } : {}),
    }
    return {
      notification,
      artifactIds: [
        ...resolvedMedia.artifactIds,
        ...(single?.artifactIds ?? []),
        ...(debugStill?.artifactIds ?? []),
      ],
      attachmentRecords: [
        ...resolvedMedia.attachmentRecords,
        ...(debugStill?.attachmentRecords ?? []),
      ],
      ...(debugStill !== null ? { debugStill: debugStill.attachment } : {}),
      ...(posterArtifactId === undefined ? {} : { posterArtifactId }),
      deviceName,
      ...(occupancyPlace === '' ? {} : { occupancyPlace }),
      grouped: resolved.grouped,
      cameraPictures: resolved.cameraPictures,
      ...(live.omitted !== undefined ? { liveOmitted: live.omitted } : {}),
      ...(reviewSource !== undefined ? { reviewSource } : {}),
      ...(resolved.stillTakenAt !== undefined ? { stillTakenAt: resolved.stillTakenAt } : {}),
      // Immutable: a new notification, never a mutated one. The AI pass runs
      // after this returns and must not be able to edit a value the confirm
      // gate has already judged.
      // What the AI wrote is the body, closed or not.
      withAiText: (aiText) => {
        const { closed: _closed, ...rest } = notification
        return { ...rest, body: renderBody(aiText) }
      },
    }
  }

  /** Only a definite answer drops a file: a read that failed keeps it (D49). */
  private async raisedMediaGone(artifactId: string): Promise<boolean> {
    if (this.deps.raisedMediaState === undefined) return false
    try {
      return (await this.deps.raisedMediaState(artifactId)) === 'gone'
    } catch {
      return false
    }
  }

  /**
   * The notification of a row an addon raised (planning#1504): its frozen words, its own
   * destination and the media it named. Nothing is looked up about a device or a rule, no button
   * is minted, and a media file that is gone by now is left out and logged. Its choices become
   * buttons for a person's own app alone.
   */
  private async buildRaised(
    entry: NcOutboxEntry,
    raise: NcOutboxRaise,
    target: NcTargetRef,
  ): Promise<NcBuiltNotification> {
    const actions = this.raisedChoiceButtons(entry, raise, target)
    const face = isOwnApp(target) ? await this.deps.raisedFace?.(raise) : undefined
    const attachments: NcNotificationAttachment[] = []
    for (const attachment of this.frozenArtifactAttachments(entry)) {
      const id = attachment.artifactId
      if (id !== undefined && (await this.raisedMediaGone(id))) {
        this.deps.logger.warn('raised notification sent without a media file that is gone', {
          tags: { deviceId: entry.deviceId },
          meta: { id: entry.id, ruleId: entry.ruleId, artifactId: id, kind: attachment.mediaType },
        })
        continue
      }
      attachments.push(attachment)
    }
    const open = decideOpenTarget(raisedOpenInput(raise.open))
    if (raise.open !== undefined && open === undefined) {
      this.deps.logger.warn('raised notification sent without its open target: it is not valid', {
        tags: { deviceId: entry.deviceId },
        meta: { id: entry.id, ruleId: entry.ruleId },
      })
    }
    const notification: NcNotificationInput = {
      body: raise.body,
      title: raise.title,
      priority: clampPriority(entry.payload.priority),
      ...frontFields(entry),
      ...(open !== undefined && 'url' in open ? { clickUrl: open.url } : {}),
      ...(open !== undefined ? { open } : {}),
      ...(this.deps.categoryOf !== undefined ? { category: this.deps.categoryOf(entry) } : {}),
      metadata: contentMetadataOf(entry),
      ...(raise.blocks !== undefined ? { blocks: raise.blocks } : {}),
      ...closedField(entry, raise.title),
      ...(face !== undefined ? { face } : {}),
      ...(attachments.length > 0 ? { attachments } : {}),
      ...(actions.length > 0 ? { actions } : {}),
    }
    return {
      notification,
      artifactIds: [],
      attachmentRecords: [],
      deviceName: entry.payload.ruleName,
      grouped: null,
      cameraPictures: 0,
      withAiText: () => notification,
    }
  }

  /**
   * The buttons of a raised row's choices, for the one kind of delivery that can answer them: a
   * tap is the answer of the person the delivery is registered for, so only a delivery
   * registered for one owner carries them (the condition of {@link byDeliveryId}). Every other
   * target, and every group, gets the words alone, and a line says so.
   */
  private raisedChoiceButtons(
    entry: NcOutboxEntry,
    raise: NcOutboxRaise,
    target: NcTargetRef,
  ): readonly NotificationAction[] {
    const choices = raise.choices ?? []
    if (choices.length === 0) return []
    if (isOwnApp(target) && this.deps.deliveryIndex !== undefined)
      return raisedChoiceActions(choices)
    this.deps.logger.info('raised choices left out', {
      tags: { deviceId: entry.deviceId },
      meta: {
        id: entry.id,
        ruleId: entry.ruleId,
        targetId: target.id,
        kind: target.kind,
        choices: choices.length,
        reason:
          target.memberIds !== undefined
            ? 'group'
            : this.deps.deliveryIndex === undefined
              ? 'no-delivery-index'
              : 'not-a-personal-app',
      },
    })
    return []
  }

  /**
   * Resolve ONE image attachment per the rule's media policy, best
   * AVAILABLE at send time. Preference order comes from the pure
   * {@link attachmentKindPreference} / {@link bestMatchingKindPreference};
   * the event owner is tried first for `immediate` entries, falling back to
   * the parent track's media set. `best-matching` leads with the crop that
   * explains the fired condition (`faceCrop`/`plateCrop`, both event-owned)
   * then degrades to the plain `best` → `keyFrame` ladders.
   */
  /**
   * Mint a signed URL for each attachment, alongside the bytes it already
   * carries. Best-effort per attachment: a failed mint leaves that one
   * bytes-only rather than costing the notification. Without this a url-mode
   * target (WhatsApp, gotify) silently received NO media — the degrade engine
   * drops a bytes-only attachment for them (`attachment:noUrl`).
   */
  /**
   * A failed footage render is best-effort — ship the still, skip the video.
   *
   * There is nothing to wait for: the clip ring only grows FORWARD, so a window
   * it does not already cover will never be covered by retrying. (An earlier
   * revision deferred delivery here, when clips were cut from finalized
   * recording segments; retrying under the pre-buffer would just age the
   * pre-roll out of the ring.)
   *
   * WARN, not debug. This is a branch that silently drops work the operator
   * explicitly asked for, and at debug it produced no line at all in the
   * default configuration — a notification arriving without the gif its rule
   * requested looked, in the log, exactly like a rule that never wanted one.
   */
  private notePendingFootage(
    entry: NcOutboxEntry,
    err: unknown,
    what: 'gif' | 'clip' | 'audio',
  ): void {
    this.deps.logger.warn(`${what} attachment render failed — shipping without it`, {
      tags: { deviceId: entry.payload.subject.deviceId },
      meta: {
        ruleId: entry.ruleId,
        eventId: entry.recordId,
        error: String(err),
        action: 'send-without-video',
      },
    })
  }

  /**
   * What one delivery's media resolve produced: the attachments ready to ship (bytes plus the id
   * of the body in the hub store) and the ids the artefact INDEX assigned them, in the same order
   * — still first, then gif, then clip.
   *
   * `artifactIds` is what lets a delivery's outbox row later answer "which artefact was this
   * trigger's picture" (`getHistory.artifactIds`) without a second write path — the outbox writes
   * back exactly the ids this method handed to a SUCCESSFUL send, never re-deriving them.
   *
   * The body is readable by the delivery's recipients and the rule's owner only
   * ({@link mediaReaders}); a store that cannot take a body leaves that attachment bytes-only.
   */
  private async withArtifactUrls(
    entry: NcOutboxEntry,
    target: NcTargetRef,
    attachments: ReadonlyArray<{
      mediaType: NcResolvedAttachment['mediaType']
      bytes: Uint8Array<ArrayBuffer>
      mime: string
      name: string
    }>,
    given: {
      readonly posterArtifactId?: string | undefined
      /** The id a phone already holds for the GIF. */
      readonly reserved?: NcArtifactReservation | null
    } = {},
  ): Promise<NcStoredAttachments> {
    const index = this.deps.indexArtifact
    if (index === undefined) return bytesAlone(attachments)
    const out: Array<{
      mediaType: NcResolvedAttachment['mediaType']
      bytes: Uint8Array<ArrayBuffer>
      mime: string
      name: string
      artifactId?: string
    }> = []
    const artifactIds: string[] = []
    const shipped: NcShippedFile[] = []
    let posterId: string | null = given.posterArtifactId ?? null
    const common = await this.publishMetaOf(entry, target)
    for (const att of attachments) {
      const kind = artifactKindForMediaType(att.mediaType)
      const meta: NcArtifactPublishMeta = {
        ...common,
        kind,
        ...(posterId !== null && kind !== 'event-still' && kind !== 'event-audio'
          ? { posterArtifactId: posterId }
          : {}),
      }
      const reserved = att.mediaType === 'gif' ? (given.reserved ?? undefined) : undefined
      const pub = await index(att.bytes, att.mime, meta, reserved).catch(() => ({
        artifactId: null,
      }))
      if (kind === 'event-still' && pub.artifactId !== null) posterId = pub.artifactId
      if (pub.artifactId === null) {
        this.deps.logger.warn('notification media not stored: it ships as bytes only', {
          tags: { deviceId: entry.deviceId },
          meta: { ruleId: entry.ruleId, targetId: target.id, kind },
        })
        out.push({ ...att })
        shipped.push({ mediaType: att.mediaType })
        continue
      }
      artifactIds.push(pub.artifactId)
      out.push({ ...att, artifactId: pub.artifactId })
      shipped.push({ mediaType: att.mediaType, artifactId: pub.artifactId })
    }
    return {
      attachments: out,
      artifactIds,
      attachmentRecords: attachmentRecords(shipped),
    }
  }

  /** What a stored file of this delivery is filed under, whatever its kind. */
  private async publishMetaOf(
    entry: NcOutboxEntry,
    target: NcTargetRef,
  ): Promise<Omit<NcArtifactPublishMeta, 'kind' | 'posterArtifactId'>> {
    const { deviceId, linkedCameraIds, timestamp } = entry.payload.subject
    return {
      deviceId: deviceId > 0 ? deviceId : null,
      // A linked set's artefact is about EVERY camera it shows (ADR 0632).
      deviceIds:
        linkedCameraIds !== undefined ? [...linkedCameraIds] : deviceId > 0 ? [deviceId] : [],
      capturedAt: timestamp,
      ruleId: entry.ruleId,
      ruleName: entry.payload.ruleName,
      ...(entry.payload.gateOwner === undefined ? {} : { gateOwner: entry.payload.gateOwner }),
      readerUserIds: await this.mediaReaders(entry, target),
    }
  }

  /**
   * Who of this row waits for its footage (D1334). Null when everybody does, or it asks for none:
   * the row is then built as one message with everything in it.
   */
  private async planFootage(
    entry: NcOutboxEntry,
    target: NcTargetRef,
  ): Promise<NcFootagePlan | null> {
    const { mediaGif, mediaClip, mediaAudio, memberRetry } = entry.payload
    const wanted = mediaGif === true || mediaClip === true || mediaAudio === true
    if (!wanted || this.deps.renderEventMedia === undefined || raiseOf(entry) !== undefined) {
      return null
    }
    if (target.hasFallbackMembers === true) return null
    const stopped = target.stoppedMemberIds ?? []
    const priority = priorityOf(entry)
    const { recipients, phones } = await this.lateMediaOf(
      (memberRetry?.members ?? target.memberIds ?? [target.id]).filter(
        (id) =>
          !stopped.includes(id) &&
          priority >= (target.memberFloors?.get(id) ?? Number.NEGATIVE_INFINITY),
      ),
      target,
    )
    const held = this.footageJobs.get(entry.id)
    if (phones.size === 0 && held === undefined) return null
    // Only a GIF has an entry a phone can ask for again: a rule that wants more waits for all of it.
    const gifAlone = mediaGif === true && mediaClip !== true && mediaAudio !== true
    const doesNotWait = [...phones.values()].some(
      (lateMedia) => lateMedia === 'left-out' || gifAlone,
    )
    if (held === undefined && !doesNotWait) return null
    const job = held ?? this.startFootage(entry, target)
    const split = splitByFootage({
      recipients,
      phones,
      gifAlone,
      isRetry: memberRetry !== undefined,
    })
    return { job, split, phones }
  }

  /**
   * Who of `asked` the message can reach at all (a member that is switched off is no reason for a
   * second round), and what each that is a phone of ours does with footage still being made.
   */
  private async lateMediaOf(
    asked: readonly string[],
    target: NcTargetRef,
  ): Promise<Pick<NcFootagePlan, 'phones'> & { readonly recipients: readonly string[] }> {
    const phones = new Map<string, TargetLateMedia>()
    const recipients: string[] = []
    for (const id of asked) {
      // A member that cannot be read is sent to like any other: it waits.
      const ref = id === target.id ? target : await this.resolveTarget(id).catch(() => null)
      if (ref?.enabled === false) continue
      recipients.push(id)
      if (ref?.lateMedia !== undefined) phones.set(id, ref.lateMedia)
    }
    return { recipients, phones }
  }

  private startFootage(entry: NcOutboxEntry, target: NcTargetRef): NcFootageJob<NcRuleAiOutcome> {
    const rendered = this.renderFootage(entry).then(
      ({ attachments }) => attachments,
      (err: unknown) => {
        this.notePendingFootage(entry, err, 'gif')
        return []
      },
    )
    const startedAt = this.now()
    const window = this.gifWindow(entry, startedAt)
    return this.footageJobs.start(entry.id, {
      startedAt,
      now: this.now,
      reserving:
        entry.payload.mediaGif === true
          ? this.promiseGif(entry, target, window)
          : Promise.resolve(null),
      tellUntil: window.giveUpAtMs - NC_GIF_MAKING_MS,
      rendered,
      giveUp: (reserved) => {
        this.deps.logger.info('notification GIF given up: its id answers that it is gone', {
          tags: { deviceId: entry.deviceId },
          meta: { ruleId: entry.ruleId, eventId: entry.recordId, artifactId: reserved.artifactId },
        })
        void this.deps.giveUpArtifact?.(reserved, entry.deviceId)
      },
    })
  }

  /** When the GIF of the row is expected, and when nobody is making it any more. */
  private gifWindow(entry: NcOutboxEntry, now: number): NcArtifactMaking {
    const postRollSec = entry.payload.mediaClipPostRollSec ?? NC_CLIP_POST_ROLL_DEFAULT_SEC
    const filmedAt = this.footageAnchorOf(entry).atMs + postRollSec * 1000
    const readyAtMs = Math.round(Math.max(now, filmedAt) + NC_GIF_MAKING_MS)
    return {
      readyAtMs,
      giveUpAtMs: Math.min(readyAtMs + NC_GIF_GIVE_UP_AFTER_MS, now + NC_GIF_PROMISE_MAX_MS),
    }
  }

  /** Never rejects: without an id the message names no GIF, and the GIF joins the history when made. */
  private async promiseGif(
    entry: NcOutboxEntry,
    target: NcTargetRef,
    window: NcArtifactMaking,
  ): Promise<NcArtifactReservation | null> {
    const reserve = this.deps.reserveArtifact
    if (reserve === undefined) return null
    try {
      const meta: NcArtifactPublishMeta = {
        ...(await this.publishMetaOf(entry, target)),
        kind: 'event-gif',
      }
      return await reserve('image/gif', meta, window)
    } catch (err) {
      this.deps.logger.info('notification GIF has no id before it is made', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, eventId: entry.recordId, error: String(err) },
      })
      return null
    }
  }

  /**
   * The deadline of a message that is told at once, or null for one that waits for its footage: a
   * device event without footage, and any message whose footage is made apart.
   */
  private pushDeadline(
    entry: NcOutboxEntry,
    footage: NcFootagePlan | null,
    startedAt: number,
  ): NcPushDeadline | null {
    const { mediaGif, mediaClip, mediaAudio } = entry.payload
    const wantsFootage = mediaGif === true || mediaClip === true || mediaAudio === true
    const atOnce =
      footage === null ? entry.recordKind === 'device-event' && !wantsFootage : !footage.split.waits
    if (!atOnce) return null
    const waking = this.stillWaitBoundMs(entry, startedAt) - NC_STILL_WAIT_MS
    const storedAt = startedAt + NC_PUSH_WITHIN_MS + waking
    return { pictureAt: storedAt - NC_STORE_WITHIN_MS, storedAt }
  }

  /** `work`, or `otherwise` once `until` has passed: the message does not wait for it any longer. */
  private async byDeadline<T>(
    entry: NcOutboxEntry,
    ask: {
      readonly work: Promise<T>
      readonly until: number | undefined
      readonly what: string
      readonly otherwise: () => T
    },
  ): Promise<T> {
    if (ask.until === undefined) return ask.work
    try {
      return await withinMs(ask.work, Math.max(0, ask.until - this.now()), ask.what)
    } catch (err) {
      if (!(err instanceof WithinMsTimeout)) throw err
      this.deps.logger.warn('notification leaves without waiting any longer', {
        tags: { deviceId: entry.deviceId },
        meta: { ruleId: entry.ruleId, eventId: entry.recordId, for: ask.what },
      })
      return ask.otherwise()
    }
  }

  /** The footage of the row, stored and named; once per row, whoever asks. Never rejects. */
  private fileFootage(
    entry: NcOutboxEntry,
    target: NcTargetRef,
    job: NcFootageJob<NcRuleAiOutcome>,
    posterArtifactId: string | undefined,
  ): Promise<NcFootageFiles> {
    return job.publish(async (rendered, reserved) => {
      try {
        const filed = await this.withArtifactUrls(entry, target, rendered, {
          posterArtifactId,
          reserved,
        })
        this.deps.deliveryIndex?.addMedia(
          entry.id,
          filed.attachments.flatMap(({ mediaType, artifactId }) => {
            const kind = deliveryKindOf(mediaType)
            return kind === null || artifactId === undefined ? [] : [{ kind, artifactId }]
          }),
        )
        this.deps.logger.info('notification footage made apart from its message', {
          tags: { deviceId: entry.deviceId },
          meta: {
            ruleId: entry.ruleId,
            targetId: target.id,
            eventId: entry.recordId,
            files: attachedKinds(filed.attachments),
            eventToReadyMs: this.now() - entry.payload.subject.timestamp,
          },
        })
        return {
          media: filed.attachments,
          artifactIds: filed.artifactIds,
          attachments: filed.attachmentRecords,
        }
      } catch (err) {
        this.deps.logger.warn('notification footage could not be stored', {
          tags: { deviceId: entry.deviceId },
          meta: { ruleId: entry.ruleId, eventId: entry.recordId, error: String(err) },
        })
        return NO_FOOTAGE_FILES
      }
    })
  }

  /**
   * The attachments a row was CREATED with, in order.
   *
   * By id only: the bytes were never in this process (a timelapse is rendered by the recorder and
   * stored in the hub), and a durable outbox row must never carry an mp4. The notifier reads the
   * body by id for a bytes target and mints a link for a url one. A row written before the hub
   * store (a URL, or the single `artifact` key) names nothing a notifier can read now: that
   * attachment is left out, on the record.
   */
  private frozenArtifactAttachments(entry: NcOutboxEntry): readonly NcNotificationAttachment[] {
    const tags = { deviceId: entry.deviceId }
    const out: NcNotificationAttachment[] = []
    for (const artifact of entry.payload.artifacts ?? []) {
      if (typeof artifact.artifactId !== 'string' || artifact.artifactId.length === 0) {
        this.deps.logger.warn(
          'outbox row names a media attachment with no hub artifact id: it is left out',
          { tags, meta: { ruleId: entry.ruleId, mediaType: artifact.mediaType } },
        )
        continue
      }
      out.push({
        mediaType: artifact.mediaType,
        artifactId: artifact.artifactId,
        mime: artifact.mime,
        name: artifact.name,
        ...(artifact.undrawn === true ? { undrawn: true } : {}),
      })
    }
    if ('artifact' in entry.payload && entry.payload.artifact !== undefined) {
      this.deps.logger.warn(
        'outbox row carries the legacy single artifact key, which names no hub artifact: it is left out',
        { tags, meta: { ruleId: entry.ruleId } },
      )
    }
    return out
  }

  /**
   * Who may read this delivery's media: the target's owner, a group's members' owners, and the
   * rule's owner. The rule owner is included for a global rule too, and nothing here ever widens
   * to every signed-in caller.
   */
  private async mediaReaders(
    entry: NcOutboxEntry,
    target: NcTargetRef,
  ): Promise<readonly string[]> {
    const readers = await collectMediaReaders(
      {
        resolveTarget: (id) => this.resolveTarget(id),
        ruleOwnerOf: async () => this.deps.ruleOwnerOf?.(entry.ruleId),
        logger: this.deps.logger,
        deviceId: entry.deviceId,
        ruleId: entry.ruleId,
      },
      [target],
    )
    const { audience } = entry.payload
    return audience === undefined ? readers : readers.filter((userId) => audience.includes(userId))
  }

  /**
   * The composed picture of the members that get it, published like the group's own media. Null
   * when no camera's picture landed: those members keep the group's list, which has none either.
   */
  private async singlePicture(
    { entry, memberIds }: NcSinglePictureMembers,
    target: NcTargetRef,
  ): Promise<NcSinglePicture | null> {
    // Read after the pictures per camera: their wait is over, so what is composed is what landed.
    const view = readOutboxGroup(entry.payload.group)
    const tiles = groupedTileMembers(view)
    const still =
      view !== undefined && tiles !== null
        ? (await this.groupedMosaic(entry, view, tiles)).attachment
        : await this.resolveAttachment(entry, 'any')
    if (still === null) return null
    const { attachments, artifactIds, attachmentRecords } = await this.withArtifactUrls(
      entry,
      target,
      [{ mediaType: still.mediaType, bytes: still.bytes, mime: still.mime, name: still.name }],
    )
    const [attachment] = attachments
    return attachment === undefined
      ? null
      : { memberIds, attachment, artifactIds, attachmentRecords }
  }

  /**
   * An alarm as one picture per camera (D1321): the grouped tiles' own reads and shared wait, one
   * picture kept per camera, rendered as the rule asked. A camera without one is named.
   */
  private async alarmPictures(
    entry: NcOutboxEntry,
    tiles: readonly NcAlarmCameraTile[],
  ): Promise<NcAlarmCameraPictures> {
    const { stills } = await this.groupedTileStills(
      entry,
      tiles.map((tile) => tile.member),
      { perCamera: true },
    )
    const landed = alarmPicturesPerCamera(tiles, stills)
    for (const cameraId of landed.missing) {
      this.deps.logger.info('alarm notification: a camera has no picture and is left out', {
        tags: { deviceId: cameraId },
        meta: { ruleId: entry.ruleId, recordId: entry.recordId },
      })
    }
    return landed
  }

  /** The full attachment list: the policy still (zone-cropped when the rule
   *  froze zone ids) plus the footage cut from the broker's clip ring when
   *  requested. Each part is best-effort — a failed crop falls back to the
   *  uncropped still, a failed render just omits the video. A grouped row also
   *  hands back the tiles its mosaic was composed from, for the gate and the
   *  analyst to judge ({@link NcBuiltNotification.grouped}). */
  private async resolveAttachments(
    entry: NcOutboxEntry,
    alarmTiles?: readonly NcAlarmCameraTile[],
    /** Given when the footage is made apart: it is not rendered here and nothing waits for it. */
    apart?: NcFootageResult,
  ): Promise<NcResolvedAttachments> {
    const out: Array<{
      mediaType: NcResolvedAttachment['mediaType']
      bytes: Uint8Array<ArrayBuffer>
      mime: string
      name: string
    }> = []
    // THE POLL WAITS FOR ABSENCE, NOT FOR IMPROVEMENT — but "absence" is about
    // the frame the rule NEEDS, and only a record that can still gain one is
    // allowed to wait for it.
    //
    // Asking `trigger-only` unconditionally cost a live alarm 3 s for nothing.
    // Device 107, 22:26:34: a second scream inside `NC_STILL_SHELF_REUSE_MS`
    // names a new owner id pointing at the FIRST scream's photograph (D178 —
    // photographed once by one shelf), so its instant is 6.1 s before this
    // trigger and no second capture was ever going to happen. The bound was
    // spent polling for a frame that did not exist, on a notification about a
    // crying child.
    //
    // Asking `any` unconditionally then reopened the case it was meant to fix,
    // because the fix was justified by an assumption rather than a check —
    // *"tracks are unaffected: at first look their media has not landed at
    // all"*. On a doorstep camera it has: a person walks up the drive before
    // reaching the door, so the track is seconds old and already carries its
    // best shot when the zone condition fires. Device 101, 'Persona su Uscio',
    // track 98184eb9 (27/08): the first look found the keyFrame from −5965 ms —
    // subject on the road, doorstep empty — degraded both gates, shipped it,
    // and never spent the bound. `firstFrame` (+203 ms, 37.5% inside Uscio)
    // landed 200 ms later.
    //
    // So the discriminator is the RECORD, not the frame: a live visual track
    // accretes media after its trigger, and nothing else does.
    // D692 §6.2: a grouped row of two or more members gets a MOSAIC, one tile per
    // subject, with its own shared still wait. A group of one is a plain row: null here,
    // and the single-still path below runs byte for byte.
    const groupView = readOutboxGroup(entry.payload.group)
    const groupMembers = groupedTileMembers(groupView)
    const groupTiles = entry.payload.media === 'none' ? null : groupMembers
    const memberTrackIds = (groupView?.members ?? []).map((m) => m.trackId)
    // ONE clock for the delivery's picture: the first look's own cut (a parcel's
    // ring frame) and the poll after it spend the same still wait.
    const stillStartedAt = this.now()
    const firstLook =
      groupTiles !== null
        ? null
        : await this.resolveAttachment(entry, canStillGainMedia(entry) ? 'trigger-only' : 'any')
    // TWO MEDIA, TWO CLOCKS — and the slower one does not get to choose the
    // faster one's content.
    //
    // The still used to be re-resolved AFTER the footage render. The render
    // blocks 7-8 s (a 6 s post-roll plus the cut), and by then the ladder is
    // reading a track that has walked away: its first rung is the track's best
    // shot, which is a frame from seconds later. That is how a notification
    // called 'Persona su Uscio' shipped an empty doorstep (operator report,
    // 2026-08-21; the frame that shipped was +4901 ms).
    //
    // So the render is STARTED here and awaited at the end, while the still
    // polls on its own bound and freezes at the first frame that is about the
    // trigger. The wait the re-read used to piggyback on (D58: gate on whether
    // the media LANDED, never on how long we happened to take) is still there —
    // it is just the poll's own, and it stops at the first landing rather than
    // taking whatever is best when the render happens to finish.
    const footagePending = apart ?? this.renderFootage(entry)
    const perCamera =
      alarmTiles === undefined ? null : (await this.alarmPictures(entry, alarmTiles)).pictures
    const mosaic =
      perCamera !== null
        ? {
            attachment: perCamera[0] === undefined ? null : imageOf(perCamera[0].still),
            stills: perCamera.map((p) => p.still),
          }
        : groupView !== undefined && groupTiles !== null
          ? await this.groupedMosaic(entry, groupView, groupTiles)
          : null
    let waitedMs = 0
    let still: NcResolvedAttachment | null
    if (mosaic !== null) still = mosaic.attachment
    else if (firstLook !== null || entry.payload.media === 'none') still = firstLook
    else {
      const waited = await this.waitForStill(entry, stillStartedAt)
      still = waited.still
      waitedMs = waited.waitedMs
    }
    // EVERY row of a group of two or more carries its tile set — empty when the rule ships no
    // media or nothing landed — so the gate and the analyst can never fall back to whatever
    // else ships (D692 §6.2 item 9).
    const grouped: NcGroupedTileSet | null =
      groupView !== undefined && groupMembers !== null
        ? {
            windowKey: groupView.key,
            members: groupView.members.length,
            stills: mosaic?.stills ?? [],
          }
        : null
    const footage = await footagePending
    // Read after the footage await, which gives the shelf's composition more
    // time; decided BEFORE the text-only line, which they can make untrue.
    const linkedStills = perCamera === null ? await this.linkedExtraStills(entry) : []
    const extras: readonly NcResolvedImage[] =
      perCamera === null
        ? linkedStills
        : perCamera.slice(1).map(({ cameraId, still: picture }) => ({
            ...imageOf(picture),
            name: cameraPictureName(cameraId),
          }))
    if (still !== null) {
      // Rendered by the image stage already (D897) — a mosaic is composed of
      // stage-rendered tiles. The clean frame is bookkeeping for the review
      // set: it is lifted off, never shipped.
      out.push({
        mediaType: still.mediaType,
        bytes: still.bytes,
        mime: still.mime,
        name: still.name,
      })
    } else if (entry.payload.media !== 'none' && extras.length > 0) {
      // `each`: the primary's still is missing but other cameras' landed —
      // not text-only, and not the same question for the operator.
      this.deps.logger.info(
        "no still of the primary camera could be resolved — the other linked cameras' stills ship without it",
        {
          tags: { deviceId: entry.payload.subject.deviceId },
          meta: {
            recordKind: entry.recordKind,
            recordId: entry.recordId,
            policy: entry.payload.media,
            ...(entry.payload.subject.trackId !== undefined
              ? { owner: `track:${entry.payload.subject.trackId}` }
              : {}),
            otherCameras: extras.length,
          },
        },
      )
    } else if (entry.payload.media !== 'none') {
      // The rule asked for a picture and the ladder found none. Named rather
      // than silent: this is the whole difference between "the media never
      // landed" and "the notification never wanted one", and it is the line
      // that answers a device event arriving text-only even though its marker
      // track exists (the marker landed WITHOUT its snapshot).
      this.deps.logger.info('no still could be resolved — this notification ships text-only', {
        tags: { deviceId: entry.payload.subject.deviceId },
        meta: {
          recordKind: entry.recordKind,
          recordId: entry.recordId,
          policy: entry.payload.media,
          waitedMs,
          ...(entry.payload.mediaImage !== undefined ? { image: entry.payload.mediaImage } : {}),
          // A mosaic row owns one track per member: name them all (owners below is the
          // primary's alone).
          ...(memberTrackIds.length > 1 ? { memberTrackIds } : {}),
          // Which owners were tried at all. An EMPTY list is the other failure:
          // the payload froze no media owner for this record.
          owners: [
            // D476: always an OBJECT event id — see `NcDispatcherDeps.getMediaForOwner`.
            ...(entry.payload.subject.eventId !== undefined
              ? [`object:${entry.payload.subject.eventId}`]
              : []),
            ...(entry.payload.subject.trackId !== undefined
              ? [`track:${entry.payload.subject.trackId}`]
              : []),
          ],
        },
      })
    }
    // The PRIMARY camera's footage keeps its precedence over the other
    // cameras' stills: they come last and fill whatever room the target has
    // left (the degrade engine drops by position). A primary with no picture
    // leaves the lead to the next camera, footage after it (D1321).
    const lead = still === null ? extras.slice(0, 1) : []
    out.push(...lead, ...footage.attachments, ...extras.slice(lead.length))
    return {
      attachments: out,
      grouped,
      cameraPictures:
        linkedStills.length === 0 ? 0 : linkedStills.length + (still === null ? 0 : 1),
      stillWaited: entry.payload.media !== 'none',
      ...(still?.reviewSource !== undefined ? { reviewSource: still.reviewSource } : {}),
      ...(still?.takenAt !== undefined ? { stillTakenAt: still.takenAt } : {}),
    }
  }

  /**
   * `each` (ADR 0632): the OTHER linked cameras' stills, in camera order —
   * AFTER the primary still and the primary's footage, so a target with little
   * room keeps both and the other cameras fill only what is left (the degrade
   * engine drops by position). A camera whose picture never landed is skipped
   * and named ON THAT CAMERA: a blank attachment would read as a broken camera.
   * The camera is the one the row CARRIES with each still (the one the shelf
   * photographed) — never inferred from a position in `linkedCameraIds`, which
   * a mute between capture and evaluation shifts. Named `camera-<id>.jpg`.
   */
  private async linkedExtraStills(entry: NcOutboxEntry): Promise<NcResolvedImage[]> {
    const subject = entry.payload.subject
    const out: NcResolvedImage[] = []
    for (const { ownerId, cameraId } of subject.extraStills ?? []) {
      let file = await this.linkedStillFile(entry, ownerId, cameraId)
      // D998: a camera being woken lands its picture late; wait for it, bounded.
      for (
        let polls = 0;
        file === undefined && polls < NC_LINKED_WAKE_WAIT_MS / NC_STILL_WAIT_INTERVAL_MS;
        polls += 1
      ) {
        const deadline = this.deps.stillDeadline?.(ownerId)
        if (deadline === undefined || this.now() >= deadline) break
        await this.sleep(NC_STILL_WAIT_INTERVAL_MS)
        file = await this.linkedStillFile(entry, ownerId, cameraId)
      }
      const bytes = file === undefined ? null : decodeStillBytes(file.base64)
      if (file === undefined || bytes === null) {
        this.deps.logger.info('linked camera picture missing at send — skipped', {
          tags: { deviceId: cameraId },
          meta: { recordId: entry.recordId, ruleId: entry.ruleId, ownerId },
        })
        continue
      }
      // The same stage as the primary still (D897): this camera's tracks at
      // the photograph's instant, the row's own mode. No subject of its own —
      // the sensor's subject is not on this camera.
      const image = await this.imageStage.notificationImage({
        entry,
        source: {
          bytes,
          kind: file.kind,
          timestamp: file.timestamp,
          annotated: isAnnotatedSceneKind(file.kind),
        },
        camera: cameraId,
        withSubject: false,
        locale: this.texts.language,
      })
      if (image === null) continue
      out.push({
        mediaType: 'image',
        bytes: image.bytes,
        mime: 'image/jpeg',
        name: cameraPictureName(cameraId),
      })
    }
    return out
  }

  /**
   * Footage — ONE cut, every container the rule asked for.
   *
   * The gif is derived from the video's own bytes downstream, so the two
   * attachments cannot disagree about what they show; asking for them
   * separately is what produced a gif around the event and a video after it.
   * Fail-closed: a moment no source covers contributes nothing, never a failed
   * notification. The degrade engine drops video per-target for backends that
   * take none and the still survives, so asking for one is always safe.
   *
   * `attempted` says whether this call BLOCKED — the caller re-resolves the
   * still afterwards only when it did, because that is the wait it is
   * piggybacking on.
   */
  /** The retention THIS camera's ring was asked for — see
   *  {@link NcDispatcherDeps.ringRetentionSecFor}. */
  private ringRetentionSec(deviceId: number): number {
    const asked = this.deps.ringRetentionSecFor?.(deviceId)
    return asked === undefined || !Number.isFinite(asked) ? NC_CLIP_RING_RETENTION_SEC : asked
  }

  /**
   * Where this row's footage is centred (§6.3). A v2 grouped row is about the WINDOW: its
   * footage is cut around the moment the window OPENED, so the first subject's arrival is in
   * the clip (pre- and post-roll are the rule's, unchanged). Every other row — a plain one, a
   * legacy D143 burst revision (it has no window time) — keeps the subject's own anchor.
   */
  private footageAnchorOf(entry: NcOutboxEntry): NcMediaAnchor {
    const view = readOutboxGroup(entry.payload.group)
    const subject = entry.payload.subject
    if (view === undefined || view.openedAt === undefined) return mediaAnchor(subject)
    this.deps.logger.debug('grouped row: footage anchored on the window opening', {
      tags: { deviceId: subject.deviceId },
      meta: {
        ruleId: entry.ruleId,
        rule: entry.payload.ruleName,
        windowKey: view.key,
        anchor: 'group-opened',
        anchorMs: view.openedAt,
      },
    })
    return {
      atMs: view.openedAt,
      source: 'observed',
      lagMs: Math.max(0, subject.timestamp - view.openedAt),
    }
  }

  private async renderFootage(entry: NcOutboxEntry): Promise<NcFootageResult> {
    const wantGif = entry.payload.mediaGif === true
    const wantMp4 = entry.payload.mediaClip === true
    const wantAudio = entry.payload.mediaAudio === true
    if ((!wantGif && !wantMp4 && !wantAudio) || this.deps.renderEventMedia === undefined) {
      return { attempted: false, attachments: [] }
    }
    const preRollSec = entry.payload.mediaClipPreRollSec ?? NC_CLIP_PRE_ROLL_DEFAULT_SEC
    // WHERE THE CUT IS CENTRED — the moment the event HAPPENED when the source
    // could date it, not the moment it was concluded (`media-anchor.ts`). An
    // occupancy edge is concluded minutes after the fact, and anchoring on the
    // conclusion is what put an empty parking space in the "posto libero" clip.
    const anchor = this.footageAnchorOf(entry)
    const selfDating = selfDatingKindOf(entry.payload.subject)
    if (anchorFellBack(anchor, selfDating !== null)) {
      // A branch that quietly produces the WRONG window is a branch that drops
      // work: the clip ships, it just shows the aftermath. Say so, per camera.
      // A package PICK-UP is the same news since D682: a pick-up row written
      // before D684 stores no instant, and its gif would be the doormat.
      this.deps.logger.warn(
        `${selfDating ?? 'occupancy'} footage anchored on the conclusion — moment unknown`,
        {
          tags: { deviceId: entry.payload.subject.deviceId },
          meta: {
            ruleId: entry.ruleId,
            eventId: entry.recordId,
            reason: anchor.fallback ?? 'unknown',
            anchorMs: anchor.atMs,
            consequence: 'clip covers the moment the change was concluded, not when it happened',
          },
        },
      )
    }
    // A row that sat in the outbox across a restart (or a long retry) is asking
    // for a window the ring no longer holds — BOTH cut sources read the same
    // retained buffer, so this render can only fail, twice, in two log lines
    // that describe a broker fault rather than the queueing delay that actually
    // happened. Say the true thing once and ship what there is. Measured from
    // the ANCHOR: an observed moment that predates the ring is exactly as
    // uncuttable as a queued row, and refusing it is what keeps the anchor from
    // silently becoming "the oldest frame the ring still holds".
    const ageMs = this.now() - anchor.atMs
    if (
      footageSourceFor({
        anchorMs: anchor.atMs,
        nowMs: this.now(),
        preRollSec,
        ringRetentionSec: this.ringRetentionSec(entry.payload.subject.deviceId),
      }) === 'recordings'
    ) {
      // TWO different faults land here and they are not the same news. A row
      // that waited is a queueing delay. An OBSERVED anchor that predates the
      // ring is the event itself being older than anything the broker retains
      // — a departure confirmed minutes after the car left has no footage at
      // all, and the honest answer is none rather than a cut of the aftermath.
      // Naming the right one is the difference between chasing a broker fault
      // and reading the true cause.
      const why =
        anchor.source === 'observed'
          ? 'footage window predates the clip ring — the moment is older than the ring holds'
          : 'footage window expired while queued — shipping without'
      this.deps.logger.warn(why, {
        tags: { deviceId: entry.payload.subject.deviceId },
        meta: {
          ruleId: entry.ruleId,
          eventId: entry.recordId,
          ageSec: Math.round(ageMs / 1000),
          anchoredOn: anchor.source,
          preRollSec,
          retentionSec: this.ringRetentionSec(entry.payload.subject.deviceId),
          wanted: [
            ...(wantGif ? ['gif'] : []),
            ...(wantMp4 ? ['video'] : []),
            ...(wantAudio ? ['audio'] : []),
          ],
          // What happens NEXT, so the line is not read as the end of the story.
          next: this.recordedFootagePlan(entry).kinds.length > 0 ? 'recorded-cut' : 'no-clip',
        },
      })
      if (wantAudio) {
        // The recorded cut carries no audio: the ring is the only source.
        this.deps.logger.info('event audio omitted', {
          tags: { deviceId: entry.payload.subject.deviceId },
          meta: { ruleId: entry.ruleId, eventId: entry.recordId, reason: 'ring-expired' },
        })
      }
      return this.cutRecordedFootage(entry, anchor, preRollSec)
    }
    const attachments: NcResolvedAttachment[] = []
    try {
      const media = await this.deps.renderEventMedia({
        deviceId: entry.payload.subject.deviceId,
        aroundMs: anchor.atMs,
        wantGif,
        wantMp4,
        ...(wantAudio ? { wantAudio: true } : {}),
        preRollSec,
        postRollSec: entry.payload.mediaClipPostRollSec ?? NC_CLIP_POST_ROLL_DEFAULT_SEC,
        ...(entry.payload.mediaProfile !== undefined
          ? { profile: entry.payload.mediaProfile }
          : {}),
        ...(entry.payload.mediaClipSpeed !== undefined
          ? { speed: entry.payload.mediaClipSpeed }
          : {}),
      })
      // GIF first, mp4 second — the order the degrade engine and the existing
      // attachment expectations were written against.
      if (media.gif !== null && media.gif.byteLength > 0) {
        attachments.push({
          mediaType: 'gif',
          bytes: copyBytes(media.gif),
          mime: 'image/gif',
          name: 'event.gif',
        })
      }
      if (media.mp4 !== null && media.mp4.byteLength > 0) {
        attachments.push({
          mediaType: 'video',
          bytes: copyBytes(media.mp4),
          mime: 'video/mp4',
          name: 'event.mp4',
        })
      }
      // Audio LAST of the footage: the order is the shrink order — a size cut
      // takes from the bottom (planning#1172).
      if (media.audio !== undefined && media.audio !== null && media.audio.byteLength > 0) {
        attachments.push({
          mediaType: 'audio',
          bytes: copyBytes(media.audio),
          mime: 'audio/mp4',
          name: 'event.m4a',
        })
      } else if (wantAudio) {
        this.deps.logger.info('event audio omitted', {
          tags: { deviceId: entry.payload.subject.deviceId },
          meta: {
            ruleId: entry.ruleId,
            eventId: entry.recordId,
            reason: media.audioOmitted ?? 'unknown',
          },
        })
      }
    } catch (err) {
      this.notePendingFootage(entry, err, wantMp4 ? 'clip' : wantGif ? 'gif' : 'audio')
    }
    return { attempted: true, attachments }
  }

  /**
   * Cut the footage from the RECORDINGS, for a moment the ring could not
   * serve, and hand it to the ONE notification this row sends (D686).
   *
   * ## Why the notification waits for it
   *
   * A notifier is one-shot. The earlier design (D682) sent the alert first and
   * the recorded footage as a SECOND send with the same `tag`, on the promise
   * that "a phone collapses the two" — Zentik honours no tag, so every such
   * row reached the operator as two messages (101, 2026-09-30). A moment that
   * reaches this path is already older than the ring (a pick-up is concluded
   * minutes after it happened), so waiting a few more seconds costs nothing;
   * a second message costs the operator a duplicate every time.
   *
   * The wait is bounded by {@link NC_RECORDED_FOOTAGE_WAIT_MS} and the bound is
   * handed to the recorder as `deadlineMs`, so a render nobody waits for any
   * more is abandoned, not left running. A cut that fails, throws or is not
   * ready in time costs the footage and never the notification — it ships
   * with the still, and the reason is logged per camera.
   *
   * A GIF rule is served here too (D682): the gif is derived from THIS cut's
   * bytes (`deriveGifFromClip`) — one cut, never a second renderer — and a
   * moment the recordings cannot serve ships NO gif, by named reason, rather
   * than a gif of the wrong time.
   *
   * `footageSourceFor` already said `recordings` for this row: the caller asks
   * it once, and this runs only on that answer.
   */
  private async cutRecordedFootage(
    entry: NcOutboxEntry,
    anchor: NcMediaAnchor,
    preRollSec: number,
  ): Promise<NcFootageResult> {
    const plan = this.recordedFootagePlan(entry)
    this.reportRecordedRefusals(entry, plan, anchor)
    const cut = this.deps.cutRecordedClip
    if (cut === undefined || plan.kinds.length === 0) return { attempted: false, attachments: [] }
    const startedAt = this.now()
    const videoSpeed = entry.payload.mediaClipSpeed
    const window = {
      deviceId: entry.payload.subject.deviceId,
      aroundMs: anchor.atMs,
      preRollSec,
      postRollSec: entry.payload.mediaClipPostRollSec ?? NC_CLIP_POST_ROLL_DEFAULT_SEC,
      ...(videoSpeed !== undefined ? { speed: videoSpeed } : {}),
      recordId: entry.recordId,
    }
    const key = recordedCutKey(window)
    // ONE cut per moment: every target row of this record, and every retry,
    // shares it (review H2/L3). A held cut is used even while the recorder is
    // busy — it is already here.
    let shared = this.recordedCuts.find(key, startedAt)
    let boundMs = NC_RECORDED_FOOTAGE_WAIT_MS
    if (shared !== null && !shared.settled) {
      // JOINING a cut still in flight (re-review R1). The breaker applies to
      // it as to a new cut, and the wait is only what the cut has left: a
      // fresh 30 s per extra target row is the aggregate this memo removes.
      if (this.recordedCuts.isBusy(startedAt)) {
        const outcome: NcRecordedFootageOutcome = {
          kind: 'recorder-busy',
          busyUntil: this.recordedCuts.busyUntilMs(),
        }
        this.reportRecordedOutcome(entry, plan.kinds, anchor, outcome, startedAt)
        return { attempted: false, attachments: [] }
      }
      boundMs = Math.min(
        NC_RECORDED_FOOTAGE_WAIT_MS,
        shared.deadlineMs + NC_RECORDED_CUT_JOIN_GRACE_MS - startedAt,
      )
      if (boundMs <= 0) {
        this.reportRecordedOutcome(entry, plan.kinds, anchor, { kind: 'timed-out' }, startedAt)
        return { attempted: false, attachments: [] }
      }
    }
    if (shared === null) {
      if (this.recordedCuts.isBusy(startedAt)) {
        const outcome: NcRecordedFootageOutcome = {
          kind: 'recorder-busy',
          busyUntil: this.recordedCuts.busyUntilMs(),
        }
        this.reportRecordedOutcome(entry, plan.kinds, anchor, outcome, startedAt)
        return { attempted: false, attachments: [] }
      }
      const deadlineMs = startedAt + NC_RECORDED_FOOTAGE_WAIT_MS
      shared = this.recordedCuts.start(key, startedAt, deadlineMs, () =>
        cut({ ...window, ruleId: entry.ruleId, deadlineMs }),
      )
    }
    const work = this.attachRecordedCut(entry, plan.kinds, shared)
    const outcome = await settleWithin(work, boundMs, {
      kind: 'timed-out',
    } satisfies NcRecordedFootageOutcome)
    if (outcome.kind === 'timed-out') this.recordedCuts.noteTimedOut(this.now())
    this.reportRecordedOutcome(entry, plan.kinds, anchor, outcome, startedAt)
    return {
      attempted: true,
      attachments: outcome.kind === 'attached' ? outcome.attachments : [],
    }
  }

  /** The shared cut, then this row's containers of it — never rejects. */
  private async attachRecordedCut(
    entry: NcOutboxEntry,
    wanted: readonly NcRecordedFootageKind[],
    shared: NcSharedCut,
  ): Promise<NcRecordedFootageOutcome> {
    const result = await shared.cut
    if (result.kind === 'threw') return { kind: 'threw', error: result.error }
    if (result.kind === 'refused') return { kind: 'cut-refused', reason: result.result.reason }
    try {
      const attachments = await this.recordedAttachments(entry, wanted, result.mp4, shared)
      if (attachments.length === 0) return { kind: 'no-gif' }
      return {
        kind: 'attached',
        attachments,
        profile: result.profile,
        bytes: result.mp4.byteLength,
      }
    } catch (err) {
      return { kind: 'threw', error: String(err) }
    }
  }

  /**
   * Why a kind the rule asked for is not cut from the recordings — said per
   * camera, because "where is my gif" is always asked about a camera.
   * `no-derive` included: a wiring seam, but a silent one is a dropped gif.
   */
  private reportRecordedRefusals(
    entry: NcOutboxEntry,
    plan: NcRecordedFootagePlan,
    anchor: NcMediaAnchor,
  ): void {
    const common = {
      ruleId: entry.ruleId,
      eventId: entry.recordId,
      targetId: entry.targetId,
      anchoredOn: anchor.source,
      ...(anchor.fallback !== undefined ? { anchorFallback: anchor.fallback } : {}),
      next: plan.kinds,
    }
    const tags = { deviceId: entry.payload.subject.deviceId }
    if (plan.gifRefused !== undefined) {
      this.deps.logger.info('recorded gif: none — the gif is not cut from the recordings', {
        tags,
        meta: { ...common, reason: plan.gifRefused },
      })
    }
    if (plan.videoRefused !== undefined) {
      // A pick-up with no moment would be cut around its conclusion — the
      // doormat as an mp4. None, by name.
      this.deps.logger.info('recorded video: none — the video is not cut from the recordings', {
        tags,
        meta: { ...common, reason: plan.videoRefused },
      })
    }
  }

  /** One line per recorded cut, whatever became of it, tagged per camera. The
   *  ring line said `next: recorded-cut`; this is where that story ends. */
  private reportRecordedOutcome(
    entry: NcOutboxEntry,
    wanted: readonly NcRecordedFootageKind[],
    anchor: NcMediaAnchor,
    outcome: NcRecordedFootageOutcome,
    startedAt: number,
  ): void {
    const tags = { deviceId: entry.payload.subject.deviceId }
    const common = {
      ruleId: entry.ruleId,
      eventId: entry.recordId,
      targetId: entry.targetId,
      wanted,
      anchoredOn: anchor.source,
    }
    switch (outcome.kind) {
      case 'attached':
        this.deps.logger.info('recorded footage attached', {
          tags,
          meta: {
            ...common,
            profile: outcome.profile,
            bytes: outcome.bytes,
            attachments: outcome.attachments.map((a) => a.mediaType),
            waitedMs: this.now() - startedAt,
          },
        })
        return
      case 'cut-refused':
        // `cutRecordedClip` already named the cause in its own words; this
        // line says the notification ships without the footage.
        this.deps.logger.info('recorded footage: none — the recorded cut failed', {
          tags,
          meta: { ...common, reason: outcome.reason },
        })
        return
      case 'no-gif':
        // Only reachable for a gif-only rule whose derive failed — the derive
        // logged its own reason.
        this.deps.logger.info('recorded footage: none — the gif could not be derived', {
          tags,
          meta: { ...common, reason: 'gif-derive-failed' },
        })
        return
      case 'threw':
        this.deps.logger.warn('recorded footage: none — the recorded cut threw', {
          tags,
          meta: { ...common, reason: 'threw', error: outcome.error },
        })
        return
      case 'timed-out':
        this.deps.logger.warn('recorded footage: none — not ready inside the bound', {
          tags,
          meta: {
            ...common,
            reason: 'timed-out',
            boundMs: NC_RECORDED_FOOTAGE_WAIT_MS,
            // The breaker this opened: recorded rows skip the wait until then.
            busyForMs: NC_RECORDER_BUSY_MS,
          },
        })
        return
      case 'recorder-busy':
        // A recent cut timed out: this row does not wait out the bound again
        // behind the same wedged recorder. Dropped footage, named per camera.
        this.deps.logger.info('recorded footage: none — the recorder is busy', {
          tags,
          meta: { ...common, reason: 'recorder-busy', busyUntil: outcome.busyUntil },
        })
        return
    }
  }

  /**
   * What the recorded cut for this row would CARRY — the one answer both the
   * ring line (`next`) and the cut read, so the log cannot promise a cut the
   * dispatcher will not order.
   *
   * A video when the rule asked for one. A gif only for a SELF-DATING kind
   * whose moment is KNOWN — a package pick-up (D682) or an occupancy edge
   * (D691): the gif is derived from the recorded cut's own bytes, the same way
   * the broker derives it from a ring cut — one cut, two containers, never a
   * second renderer.
   *
   * Narrow on purpose. Those are the kinds whose moment is routinely outside
   * the ring (a pick-up always; a departure whose commit waited for a sample);
   * every other kind keeps the gif behaviour it had (the ring's, or none)
   * rather than silently gaining a recorder export per notification. This
   * runs only on `footageSourceFor === 'recordings'`, so an occupancy edge the
   * ring still holds never reaches it. And
   * a pick-up that fell back to its conclusion gets no recorded footage at all,
   * gif OR video — cutting the recordings there is exactly the doormat D682
   * removed (see {@link NcRecordedGifRefusal}, {@link NcRecordedVideoRefusal}).
   */
  private recordedFootagePlan(entry: NcOutboxEntry): NcRecordedFootagePlan {
    if (this.deps.cutRecordedClip === undefined) return { kinds: [] }
    const gifRefused = this.recordedGifRefusal(entry)
    const videoRefused = this.recordedVideoRefusal(entry)
    const kinds: NcRecordedFootageKind[] = []
    if (entry.payload.mediaGif === true && gifRefused === undefined) kinds.push('gif')
    if (entry.payload.mediaClip === true && videoRefused === undefined) kinds.push('video')
    return {
      kinds,
      ...(gifRefused !== undefined ? { gifRefused } : {}),
      ...(videoRefused !== undefined ? { videoRefused } : {}),
    }
  }

  /** Why this row's video is not cut from the recordings, or `undefined` when
   *  it is (or when the rule asked for no video). */
  private recordedVideoRefusal(entry: NcOutboxEntry): NcRecordedVideoRefusal | undefined {
    if (entry.payload.mediaClip !== true) return undefined
    const subject = entry.payload.subject
    if (selfDatingKindOf(subject) !== 'package pick-up') return undefined
    if (anchorFellBack(mediaAnchor(subject), true)) return 'moment-unknown'
    return undefined
  }

  /** Why this row's gif is not cut from the recordings, or `undefined` when it
   *  is (or when the rule asked for no gif). */
  private recordedGifRefusal(entry: NcOutboxEntry): NcRecordedGifRefusal | undefined {
    if (entry.payload.mediaGif !== true) return undefined
    if (this.deps.deriveGifFromClip === undefined) return 'no-derive'
    const subject = entry.payload.subject
    if (selfDatingKindOf(subject) === null) return 'not-self-dating'
    if (anchorFellBack(mediaAnchor(subject), true)) return 'moment-unknown'
    return undefined
  }

  /**
   * The recorded attachments, gif first and video second — the order the ring
   * path ships them in. A gif that could not be derived is left out (its
   * reason already logged); the video, when asked for, still ships. A derive
   * is not started once the bound has passed: nobody would wait for it.
   */
  private async recordedAttachments(
    entry: NcOutboxEntry,
    wanted: readonly NcRecordedFootageKind[],
    mp4: Uint8Array<ArrayBuffer>,
    shared: NcSharedCut,
  ): Promise<NcResolvedAttachment[]> {
    const out: NcResolvedAttachment[] = []
    const derive = this.deps.deriveGifFromClip
    if (wanted.includes('gif') && derive !== undefined) {
      // ONE derive per cut, shared like the cut. Not started once the bound
      // has passed: nobody would wait for it.
      if (shared.gif === null && this.now() < shared.deadlineMs) {
        shared.gif = derive({
          deviceId: entry.payload.subject.deviceId,
          mp4,
          ...(entry.payload.mediaClipSpeed !== undefined
            ? { videoSpeed: entry.payload.mediaClipSpeed }
            : {}),
          ruleId: entry.ruleId,
          recordId: entry.recordId,
        })
      }
      const gif = shared.gif === null ? null : await shared.gif
      // COPIED per row, like the ring path (re-review R3): the bytes are
      // shared by every row of the moment, and a consumer that transfers or
      // mutates one row's buffer must not corrupt the next row's.
      if (gif !== null && gif.ok) {
        out.push({
          mediaType: 'gif',
          bytes: copyBytes(gif.gif),
          mime: 'image/gif',
          name: 'event.gif',
        })
      }
    }
    if (wanted.includes('video')) {
      out.push({ mediaType: 'video', bytes: copyBytes(mp4), mime: 'video/mp4', name: 'event.mp4' })
    }
    return out
  }

  /**
   * Poll the still ladder for {@link NC_STILL_WAIT_MS}, then give up.
   *
   * Runs for EVERY rule now, footage or not, and concurrently with the render:
   * the still's deadline is its own. Track media lands 1.5–5.5 s after the
   * trigger, so a notification built at the instant of the trigger routinely
   * resolves nothing and this is what recovers it.
   *
   * Each attempt asks for a frame from the trigger instant and nothing else, so
   * a poll that has not found one keeps waiting rather than settling for a
   * later frame that happens to be ranked higher. The give-up pass is the one
   * place a later frame is accepted, and it says so.
   *
   * Bounded and then abandoned — a text-only notification about a person at the
   * door beats a punctual one nobody received.
   */
  private async waitForStill(
    entry: NcOutboxEntry,
    startedAt: number = this.now(),
  ): Promise<{ readonly still: NcResolvedAttachment | null; readonly waitedMs: number }> {
    const subject = entry.payload.subject
    // An aged row does not POLL — its media either exists already or never
    // will — but it still resolves. Returning null here would have been a
    // regression the moment the first look started asking for the trigger
    // instant only: a retried row whose only frame is from later would ship
    // text-only, where before it shipped that frame.
    if (this.now() - subject.timestamp > NC_STILL_WAIT_MAX_AGE_MS) {
      return { still: await this.resolveAttachment(entry, 'any'), waitedMs: 0 }
    }
    // Nothing to wait FOR: the payload froze no media owner for this record, so
    // there is no row that could land. (The distinction the text-only line
    // already draws — an empty `owners` list is a different failure from an
    // owner that never got its picture.)
    if (subject.eventId === undefined && subject.trackId === undefined) {
      return { still: null, waitedMs: 0 }
    }
    // The time the first look already spent counts against the same bound.
    let waitedMs = Math.max(0, this.now() - startedAt)
    const waitBoundMs = this.stillWaitBoundMs(entry, startedAt)
    // A capture that ended without a picture for this owner will not bring one (D1321).
    const ended = (): boolean =>
      subject.eventId === undefined &&
      subject.trackId !== undefined &&
      this.deps.stillSettled?.(subject.trackId) === true
    // The capture this row waits on ended: one more look, then nothing else can land (D1334).
    let captureEnded = false
    // A frame of the clip at the trigger instant, cut while the poll goes on (planning#1809).
    // It never adds to the wait: a cut that has not answered when the poll ends is left.
    const wantsClip = clipFrameApplies(entry)
    const clipRefused = wantsClip ? this.clipFrameRefusal(subject.deviceId) : null
    let clip: NcClipFrameWatch | null = null
    while (waitedMs < waitBoundMs && !captureEnded && !ended()) {
      if (
        wantsClip &&
        clipRefused === null &&
        clip === null &&
        waitedMs >= NC_CLIP_FRAME_AFTER_MS
      ) {
        clip = this.watchClipFrame(entry)
      }
      const landing =
        subject.eventId === undefined && subject.trackId !== undefined
          ? this.deps.stillLanding?.(subject.trackId)
          : undefined
      if (landing === undefined) await this.sleep(NC_STILL_WAIT_INTERVAL_MS)
      else {
        captureEnded = await Promise.race([
          landing.then(() => true),
          this.sleep(NC_STILL_WAIT_INTERVAL_MS).then(() => false),
        ])
      }
      if (!captureEnded) waitedMs += NC_STILL_WAIT_INTERVAL_MS
      const still = await this.resolveAttachment(entry, 'trigger-only', startedAt + waitBoundMs)
      // The ring cut of a parcel delivery spends real time inside the attempt:
      // the bound is elapsed time, never only the count of sleeps.
      waitedMs = Math.max(waitedMs, this.now() - startedAt)
      if (still !== null) {
        this.deps.logger.info('the still landed during the bounded wait', {
          tags: { deviceId: entry.payload.subject.deviceId },
          meta: {
            ruleId: entry.ruleId,
            eventId: entry.recordId,
            waitedMs,
            kind: still.name,
          },
        })
        return { still, waitedMs }
      }
    }
    // The stored frame of the moment did not land: the clip's frame of that moment, when the cut
    // has answered, comes before any stored frame of a later one. It is drawn only now: the
    // picture of a record is drawn once, and a stored frame that landed had to be the one.
    const answered = clip?.cut ?? null
    if (answered !== null && answered.ok) {
      const fromClip = await this.stillOfClipFrame(entry, answered.base64)
      if (fromClip !== null) {
        this.noteStillSource(entry, 'clip-frame', answered, waitedMs)
        return { still: fromClip, waitedMs }
      }
    }
    // The give-up pass: the bound is spent, so a frame from later is better
    // than no frame at all. `narrowToTriggerInstant` reports the age it settled
    // for — this is the one branch that ships a picture of a different moment,
    // and it is never silent.
    const later = await this.resolveAttachment(entry, 'any')
    if (wantsClip) {
      const cut: NcClipFrameOutcome = answered ?? {
        ok: false,
        reason: clipRefused ?? (clip === null ? 'clip-not-started' : 'clip-pending'),
        tookMs: clip === null ? 0 : Math.max(0, this.now() - clip.startedAt),
      }
      this.noteStillSource(entry, later === null ? 'none' : 'later-frame', cut, waitedMs)
    }
    return { still: later, waitedMs }
  }

  /** Why this camera's clip is not asked at all, or null when it may be. */
  private clipFrameRefusal(deviceId: number): NcClipFrameMissReason | null {
    if (this.clipFrames === null) return 'no-clip-source'
    // Nothing is kept for a camera whose rules attach no clip: the cut would only be refused.
    return this.ringRetentionSec(deviceId) > 0 ? null : 'no-clip-held'
  }

  /**
   * The cut every row of this moment shares, watched for this row. Nothing awaits it: the still
   * wait reads `cut` when its poll ends.
   */
  private watchClipFrame(entry: NcOutboxEntry): NcClipFrameWatch {
    const subject = entry.payload.subject
    const watch: NcClipFrameWatch = { startedAt: this.now(), cut: null }
    void this.clipFrames?.cutOf(subject.deviceId, subject.timestamp).then((cut) => {
      watch.cut = cut
    })
    return watch
  }

  /** The clip's frame rendered as the row's picture; null when it cannot be drawn. */
  private async stillOfClipFrame(
    entry: NcOutboxEntry,
    base64: string,
  ): Promise<NcResolvedAttachment | null> {
    const bytes = decodeStillBytes(base64)
    if (bytes === null) return null
    try {
      const rendered = await this.stillOfFile(entry, {
        mediaId: nextUnstoredMediaId(),
        kind: 'keyFrame',
        base64,
        sizeBytes: bytes.byteLength,
        timestamp: entry.payload.subject.timestamp,
      })
      return rendered ?? null
    } catch (err) {
      this.deps.logger.debug('clip frame could not be rendered as the still', {
        tags: { deviceId: entry.payload.subject.deviceId },
        meta: { ruleId: entry.ruleId, recordId: entry.recordId, error: String(err) },
      })
      return null
    }
  }

  /**
   * Which source the still came from once the event's own frame did not land, or why there is
   * none (planning#1809). `clip` is `used`, or the reason the clip brought no frame.
   */
  private noteStillSource(
    entry: NcOutboxEntry,
    source: NcStillFallbackSource,
    cut: NcClipFrameOutcome,
    waitedMs: number,
  ): void {
    const subject = entry.payload.subject
    const drawn = cut.ok && source !== 'clip-frame' ? 'clip-not-rendered' : null
    this.deps.logger.info('still source decided — the event frame did not land', {
      tags: { deviceId: subject.deviceId },
      meta: {
        ruleId: entry.ruleId,
        recordId: entry.recordId,
        ...(subject.trackId !== undefined ? { trackId: subject.trackId } : {}),
        source,
        clip: drawn ?? (cut.ok ? 'used' : cut.reason),
        clipMs: cut.tookMs,
        waitedMs,
        ...(!cut.ok && cut.error !== undefined ? { error: cut.error } : {}),
      },
    })
  }

  /**
   * How long this row's still poll may run: {@link NC_STILL_WAIT_MS}, or — while
   * the shelf says a linked camera of this row is being woken — until that
   * wake gives up, at most {@link NC_LINKED_WAKE_WAIT_MS} (D998).
   */
  private stillWaitBoundMs(entry: NcOutboxEntry, startedAt: number): number {
    const subject = entry.payload.subject
    const owners = [
      ...(subject.trackId !== undefined ? [subject.trackId] : []),
      ...(subject.extraStills ?? []).map((extra) => extra.ownerId),
    ]
    let deadline: number | undefined
    for (const ownerId of owners) {
      const until = this.deps.stillDeadline?.(ownerId)
      if (until !== undefined && (deadline === undefined || until > deadline)) deadline = until
    }
    if (deadline === undefined) return NC_STILL_WAIT_MS
    return Math.max(NC_STILL_WAIT_MS, Math.min(NC_LINKED_WAKE_WAIT_MS, deadline - startedAt))
  }

  /**
   * The grouped MOSAIC (D692 §6.2): one tile per member, at most
   * {@link NC_GROUPED_MOSAIC_MAX_TILES}, composed at SEND and returned as BYTES only — a
   * composite never enters the media store (it is disqualified as model input, D154).
   *
   * Zero stills → no attachment (the caller's text-only line). One still → that still, as
   * is: a mosaic of one is a picture with a border. A composition that throws, or that drops
   * every tile, ships the FIRST subject's still and says so (§6.2 item 8).
   *
   * The stills come back WITH the picture, whatever it turned out to be: they are the raw
   * tiles the confirm gate and the AI analyst judge, so the crop judged is the crop shipped
   * (D52) and the members' media is read once per delivery, not once per consumer.
   */
  private async groupedMosaic(
    entry: NcOutboxEntry,
    view: NcGroupView,
    tiles: readonly NcOutboxGroupMemberV2[],
  ): Promise<NcGroupedMosaicOutcome> {
    const deviceId = entry.payload.subject.deviceId
    const capped = view.members.length > tiles.length
    if (capped) {
      this.deps.logger.info('grouped mosaic: tiles capped', {
        tags: { deviceId },
        meta: {
          ruleId: entry.ruleId,
          rule: entry.payload.ruleName,
          windowKey: view.key,
          members: view.members.length,
          tiles: tiles.length,
        },
      })
    }
    const { stills, misses } = await this.groupedTileStills(entry, tiles)
    for (const miss of misses) {
      // Still COUNTED in the sentence — the text is built from the members, not the tiles.
      this.deps.logger.info('grouped mosaic: no still for a member — tile omitted', {
        tags: { deviceId },
        meta: {
          ruleId: entry.ruleId,
          rule: entry.payload.ruleName,
          windowKey: view.key,
          trackId: miss.trackId,
          reason: miss.reason,
        },
      })
    }
    const first = stills[0]
    if (first === undefined) return { attachment: null, stills }
    const firstStill: NcResolvedAttachment = {
      mediaType: 'image',
      bytes: first.bytes,
      mime: first.mime,
      name: first.name,
    }
    if (stills.length === 1) return { attachment: firstStill, stills }
    const render = this.deps.renderMosaic ?? renderMosaic
    try {
      const rendered = await render(
        {
          purpose: 'grouped',
          // No words in the pixels (D121): names live in the text, in tile order.
          captions: 'none',
          tiles: stills.map((still) => ({
            jpeg: Buffer.from(still.bytes),
            deviceId,
            sourceId: still.trackId,
          })),
        },
        this.deps.logger,
      )
      if (rendered.droppedTiles >= stills.length) {
        throw new Error(`no tile could be decoded (${stills.length} offered)`)
      }
      // The picture holds the tiles the renderer COULD read; those are the ones judged.
      const composed = stills.filter((still) => rendered.composedSourceIds.includes(still.trackId))
      const result: NcGroupedMosaicResult = {
        jpeg: rendered.jpeg,
        tiles: stills.length - rendered.droppedTiles,
        omitted: misses.length + rendered.droppedTiles,
        capped,
      }
      this.deps.logger.info('grouped mosaic composed', {
        tags: { deviceId },
        meta: {
          ruleId: entry.ruleId,
          rule: entry.payload.ruleName,
          windowKey: view.key,
          members: view.members.length,
          tiles: result.tiles,
          omitted: result.omitted,
          capped: result.capped,
        },
      })
      // Copy into a fresh ArrayBuffer-backed view — the send input's exact type (a sharp
      // Buffer may sit on a pooled ArrayBufferLike).
      const bytes = new Uint8Array(result.jpeg.byteLength)
      bytes.set(result.jpeg)
      return {
        attachment: { mediaType: 'image', bytes, mime: 'image/jpeg', name: 'mosaic.jpg' },
        stills: composed,
      }
    } catch (err) {
      this.deps.logger.warn('grouped mosaic could not be composed — shipping the first subject', {
        tags: { deviceId },
        meta: {
          ruleId: entry.ruleId,
          rule: entry.payload.ruleName,
          windowKey: view.key,
          trackId: first.trackId,
          offered: stills.length,
          error: String(err),
        },
      })
      // What ships is the first subject's still alone, so that is the only tile judged.
      return { attachment: firstStill, stills: [first] }
    }
  }

  /**
   * ONE shared still wait across the tiled members (§6.2 item 4): every still-missing
   * member is asked together on each attempt, so three members cost
   * {@link NC_STILL_WAIT_MS}, never three times it. The same shape as
   * {@link waitForStill} — a trigger-instant look, the bounded poll, then one give-up pass
   * that accepts a later frame — over a derived entry per member
   * ({@link groupedTileEntry}: its own track, generation, zones and `matchedOn`, cropped).
   * A member aged past {@link NC_STILL_WAIT_MAX_AGE_MS} is not polled: its media exists
   * already or never will.
   */
  private async groupedTileStills(
    entry: NcOutboxEntry,
    tiles: readonly NcOutboxGroupMemberV2[],
    options: NcTileStillsOptions = {},
  ): Promise<{
    readonly stills: readonly NcGroupedTileStill[]
    readonly misses: readonly NcGroupedTileMiss[]
  }> {
    const image = options.perCamera === true ? entry.payload.mediaImage : undefined
    const entries = tiles.map((m) => groupedTileEntry(entry, m, image))
    const found = new Map<number, NcGroupedTileStill>()
    const look = async (freshness: NcStillFreshness, indexes: readonly number[]): Promise<void> => {
      await Promise.all(
        indexes.map(async (index) => {
          const tileEntry = entries[index]
          const m = tiles[index]
          if (tileEntry === undefined || m === undefined) return
          // `resolveAttachment` answers null, never throws: it catches every owner read
          // itself, so there is no failure to tell apart from "nothing landed".
          const still = await this.resolveAttachment(tileEntry, freshness)
          if (still !== null) {
            found.set(index, {
              trackId: m.trackId,
              className: m.className,
              bytes: still.bytes,
              mime: still.mime,
              name: still.name,
            })
          }
        }),
      )
    }
    // One picture per camera: a camera that has one is not asked for another.
    let looked = false
    const covered = (): ReadonlySet<number | undefined> =>
      new Set(
        options.perCamera === true ? [...found.keys()].map((i) => tiles[i]?.eventDeviceId) : [],
      )
    const missing = (): number[] => {
      const cameras = covered()
      return tiles.flatMap((m, index) =>
        found.has(index) || (m.eventDeviceId !== undefined && cameras.has(m.eventDeviceId))
          ? []
          : [index],
      )
    }
    const pollable = (): number[] =>
      missing().filter((index) => {
        const owner = tiles[index]?.trackId
        // Its capture ended without a picture: the give-up pass below is its last look.
        if (owner !== undefined && this.deps.stillSettled?.(owner) === true && looked) return false
        const ts = entries[index]?.payload.subject.timestamp
        return ts !== undefined && this.now() - ts <= NC_STILL_WAIT_MAX_AGE_MS
      })
    await look('trigger-only', pollable())
    looked = true
    const startedAt = this.now()
    for (
      let waited = 0;
      waited < this.stillWaitBoundMs(entry, startedAt) && pollable().length > 0;
      waited += NC_STILL_WAIT_INTERVAL_MS
    ) {
      await this.sleep(NC_STILL_WAIT_INTERVAL_MS)
      await look('trigger-only', pollable())
    }
    // The give-up pass: the bound is spent, a later frame beats no tile at all.
    await look('any', missing())
    const stills: NcGroupedTileStill[] = []
    const misses: NcGroupedTileMiss[] = []
    tiles.forEach((m, index) => {
      const still = found.get(index)
      if (still !== undefined) stills.push(still)
      else misses.push({ trackId: m.trackId, reason: 'no-still' })
    })
    return { stills, misses }
  }

  /**
   * Drop the candidate stills that show the subject OUTSIDE the zone that fired
   * the rule. A filter, never a re-rank: the ladder still decides which kind of
   * picture the rule gets, among the frames that are about the right thing.
   *
   * Every unanswerable case returns the list untouched — no frozen zones, no
   * track to trail, no dep wired, no polygon resolved, an empty trail, or a
   * throw. And when nothing qualifies, the full list comes back: a real picture
   * beats no picture (the same rule D212 settled for the best shot).
   */
  private async narrowToTriggerZone(
    entry: NcOutboxEntry,
    ordered: readonly MediaFileBytes[],
    freshness: NcStillFreshness,
  ): Promise<readonly MediaFileBytes[]> {
    const zoneIds = entry.payload.triggerZoneIds
    const trackId = entry.payload.subject.trackId
    const getTrail = this.deps.getSubjectTrail
    const deviceId = entry.payload.subject.deviceId
    // `ordered.length < 2` used to stand down here too: with one candidate
    // there is nothing to CHOOSE between. Under `trigger-only` there still is
    // something to decide — whether that one candidate is about the right
    // place, or whether the poll should keep waiting for one that is.
    const strict = freshness === 'trigger-only'
    if (
      zoneIds === undefined ||
      zoneIds.length === 0 ||
      trackId === undefined ||
      getTrail === undefined ||
      (ordered.length < 2 && !strict)
    ) {
      return ordered
    }
    try {
      const [polygons, trail] = await Promise.all([
        this.deps.getZonePolygons?.(deviceId, zoneIds) ?? Promise.resolve([]),
        getTrail(deviceId, trackId),
      ])
      const kept = selectTriggerZoneCandidates({
        candidates: ordered,
        trail,
        polygons,
        triggerAt: entry.payload.subject.timestamp,
        strict,
      })
      if (kept.length === 0) {
        // Not a drop — a DEFERRAL, and the bounded wait is what makes it one.
        // Named because the alternative is a poll nobody can explain: this is
        // the line that says the frames on disk were about the wrong place.
        this.deps.logger.debug('no still from the zone that fired the rule — still waiting', {
          tags: { deviceId },
          meta: {
            ruleId: entry.ruleId,
            trackId,
            zoneIds: zoneIds.join(','),
            rejected: ordered.length,
          },
        })
        return kept
      }
      if (kept.length === ordered.length) return kept
      // The branch CHANGES what the operator receives, so it is never silent:
      // this is the line that answers "why did my notification show a different
      // frame than the event detail does".
      this.deps.logger.info('still narrowed to the zone that fired the rule', {
        tags: { deviceId },
        meta: {
          ruleId: entry.ruleId,
          trackId,
          zoneIds: zoneIds.join(','),
          // What the ladder WOULD have shipped, and what it ships instead.
          was: ordered[0]?.kind ?? null,
          wasOffsetMs:
            ordered[0] !== undefined
              ? ordered[0].timestamp - entry.payload.subject.timestamp
              : null,
          now: kept[0]?.kind ?? null,
          nowOffsetMs:
            kept[0] !== undefined ? kept[0].timestamp - entry.payload.subject.timestamp : null,
          dropped: ordered.length - kept.length,
        },
      })
      return kept
    } catch (err) {
      this.deps.logger.debug('trigger-zone still narrowing failed — shipping the plain ladder', {
        tags: { deviceId },
        meta: { ruleId: entry.ruleId, error: String(err) },
      })
      return ordered
    }
  }

  /**
   * Keep only the stills that are ABOUT the trigger instant.
   *
   * Applies to `delivery: 'immediate'` and nothing else: a track-end rule is
   * legitimately about the whole track, and a system event has no instant of
   * its own to be near. Under `any` the list is never emptied — the best
   * out-of-band frame ships instead, and the degrade is REPORTED, because
   * "the picture is from nine seconds later" is the difference between a
   * notification that is late and one that is about something else.
   */
  private narrowToTriggerInstant(
    entry: NcOutboxEntry,
    ordered: readonly MediaFileBytes[],
    freshness: NcStillFreshness,
  ): readonly MediaFileBytes[] {
    if (entry.payload.delivery !== 'immediate' || ordered.length === 0) return ordered
    const triggerAt = entry.payload.subject.timestamp
    const inBand = ordered.filter(
      (file) => Math.abs(file.timestamp - triggerAt) <= NC_TRIGGER_STILL_MAX_AGE_MS,
    )
    if (inBand.length > 0 || freshness === 'trigger-only') return inBand
    const chosen = ordered[0]
    if (chosen !== undefined) {
      this.deps.logger.info('no still from the trigger instant — shipping a later frame', {
        tags: { deviceId: entry.payload.subject.deviceId },
        meta: {
          ruleId: entry.ruleId,
          recordId: entry.recordId,
          // A grouped tile's derived entry shares the primary's recordId: the TRACK says
          // which member degraded (absent on a subject that has none).
          ...(entry.payload.subject.trackId !== undefined
            ? { trackId: entry.payload.subject.trackId }
            : {}),
          kind: chosen.kind,
          offsetMs: chosen.timestamp - triggerAt,
          boundMs: NC_TRIGGER_STILL_MAX_AGE_MS,
          waitedMs: NC_STILL_WAIT_MS,
        },
      })
    }
    return ordered
  }

  /**
   * A delivery whose rule draws or crops the parcel (or that is `reviewed`,
   * planning#1650: a frame for the boxes of its review set), and whose stored frames
   * are all outside the bound of the row's box, gets ONE frame from the clip
   * ring at the row's own instant (the row is dated when the delivery was
   * confirmed, the parcel at rest, so the row's box is true then). The capture
   * is made once per delivery and bounded by the still wait; a miss, a timeout
   * or a refused read leaves the pool as it was (the whole scene, no box) and
   * says why.
   */
  private async withDeliveryRingFrame(
    entry: NcOutboxEntry,
    pool: MediaFileBytes[],
    deadlineAt: number | undefined,
    reviewed = false,
  ): Promise<MediaFileBytes[]> {
    const subject = entry.payload.subject
    const mode = payloadImageMode(entry.payload)
    if (mode !== 'crop' && mode !== 'scene-boxes' && !reviewed) return pool
    if (subject.bbox === undefined) return pool
    const pastStill = this.deps.getPastStill
    if (pastStill === undefined) return pool
    const near = pool.filter((file) =>
      parcelFrameInBound(parcelFrameOffsetMs(subject, file.timestamp)),
    )
    if (reviewed) {
      // A frame with a burnt-in box cannot be reviewed: a clean one near the delivery goes first.
      const clean = near.filter((file) => !isAnnotatedSceneKind(file.kind))
      if (clean.length > 0) return [...clean, ...pool.filter((file) => !clean.includes(file))]
    } else if (near.length > 0) return pool
    const key = `${String(subject.deviceId)}:${entry.recordId}:${String(subject.timestamp)}`
    let held = this.parcelRingStills.get(key)
    if (held === undefined) {
      held = { asks: new Map(), frame: null, inFlight: null, attempts: 0 }
      this.parcelRingStills.set(key, held)
      while (this.parcelRingStills.size > 64) {
        const oldest = this.parcelRingStills.keys().next()
        if (oldest.done === true) break
        this.parcelRingStills.delete(oldest.value)
      }
    }
    const state = held
    if (state.frame !== null) return [state.frame, ...pool]
    // The rules' pictures share ONE deadline: the poll's own, else the still wait from the first
    // ask, measured on elapsed time. The review has its own, so neither spends the other's.
    const purpose = reviewed ? 'review' : 'picture'
    let ask = state.asks.get(purpose)
    if (ask === undefined || (state.inFlight === null && entry.attempts > ask.round)) {
      // First ask, or the row came back from the outbox after its picture shipped without the
      // ring frame: this attempt gets its own still wait.
      ask = { deadlineAt: deadlineAt ?? this.now() + NC_STILL_WAIT_MS, round: entry.attempts }
      state.asks.set(purpose, ask)
    }
    // A cut in flight is shared whoever started it; when it misses, this row's own time still counts.
    const shared = state.inFlight === null ? null : await state.inFlight
    if (shared !== null) return [shared, ...pool]
    if (state.inFlight === null) {
      // A miss is never remembered: the next poll asks again, until its deadline is spent. After
      // it, no new cut is started.
      if (this.now() >= ask.deadlineAt) return pool
      state.attempts += 1
      state.inFlight = this.captureDeliveryRingFrame(
        entry,
        pastStill,
        ask.deadlineAt,
        state.attempts,
      ).then((frame) => {
        state.inFlight = null
        state.frame = frame
        return frame
      })
    }
    const frame = await state.inFlight
    return frame === null ? pool : [frame, ...pool]
  }

  private async captureDeliveryRingFrame(
    entry: NcOutboxEntry,
    pastStill: NonNullable<NcDispatcherDeps['getPastStill']>,
    deadlineAt: number,
    attempt: number,
  ): Promise<MediaFileBytes | null> {
    const subject = entry.payload.subject
    const boundMs = Math.max(0, deadlineAt - this.now())
    const miss = (reason: string, error?: string): null => {
      this.deps.logger.info(
        'parcel ring frame not available — shipping the scene without its box',
        {
          tags: { deviceId: subject.deviceId },
          meta: {
            ruleId: entry.ruleId,
            recordId: entry.recordId,
            reason,
            attempt,
            atMs: subject.timestamp,
            ageMs: this.now() - subject.timestamp,
            boundMs,
            ...(error !== undefined ? { error } : {}),
          },
        },
      )
      return null
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const bound = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), boundMs)
      })
      const shot = await Promise.race([pastStill(subject.deviceId, subject.timestamp), bound])
      if (shot === 'timeout') return miss('ring-timeout')
      if (shot === null || shot.base64.length === 0) return miss('ring-no-frame')
      const bytes = decodeStillBytes(shot.base64)
      if (bytes === null) return miss('ring-undecodable')
      return {
        mediaId: nextUnstoredMediaId(),
        kind: 'keyFrame',
        base64: shot.base64,
        sizeBytes: bytes.byteLength,
        timestamp: subject.timestamp,
      }
    } catch (err) {
      return miss('ring-refused', err instanceof Error ? err.message : String(err))
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  /**
   * Every stored frame of a delivered parcel, across owners, nearest the look
   * its box is from first (the still that look stored); the ladder's own order breaks a tie (the track's frames,
   * then the event's, each by kind). Empty when no owner holds one.
   */
  private async deliveredParcelFrames(
    owners: readonly { readonly kind: 'object' | 'track'; readonly id: string }[],
    subject: NcOutboxPayload['subject'],
  ): Promise<MediaFileBytes[]> {
    const ranked: Array<{ file: MediaFileBytes; rank: number }> = []
    for (const owner of owners) {
      try {
        const files =
          owner.kind === 'object'
            ? await this.deps.getMediaForOwner(owner.kind, owner.id, eventMediaScopeOf(subject))
            : await this.deps.getMediaForOwner(owner.kind, owner.id)
        let rank = ranked.length
        for (const kind of cleanSourcePreference(owner.kind)) {
          for (const file of files) if (file.kind === kind) ranked.push({ file, rank: rank++ })
        }
      } catch (err) {
        this.deps.logger.debug('attachment media read failed', {
          meta: { owner: owner.kind, ownerId: owner.id, error: String(err) },
        })
      }
    }
    const distance = (file: MediaFileBytes): number =>
      Math.abs(parcelFrameOffsetMs(subject, file.timestamp))
    return ranked
      .sort((a, b) => distance(a.file) - distance(b.file) || a.rank - b.rank)
      .map((r) => r.file)
  }

  /**
   * The frame a delivered parcel is reviewed on (planning#1650): a clean one its box is true on,
   * from the clip ring when none is stored. Chosen apart from the rule's own picture, which the
   * flag never changes. Every other row is reviewed on the frame its picture was made from.
   */
  private async reviewSourceOf(
    entry: NcOutboxEntry,
    built: NcBuiltNotification,
  ): Promise<NcReviewSource | undefined> {
    const subject = entry.payload.subject
    if (!isDeliveredParcel(subject) || payloadImageMode(entry.payload) === 'none') {
      return built.reviewSource
    }
    const stored = await this.deliveredParcelFrames(stillOwnersOf(subject), subject)
    for (const file of await this.withDeliveryRingFrame(entry, stored, undefined, true)) {
      const bytes = decodeStillBytes(file.base64)
      if (bytes === null) continue
      return { bytes, timestamp: file.timestamp, annotated: isAnnotatedSceneKind(file.kind) }
    }
    return undefined
  }

  /**
   * The row's still: the CLEAN source frame of the trigger moment, rendered by
   * the row's picture mode (D897, `notification-image.ts`).
   *
   * The source ladder is the same for every mode — `cleanSourcePreference`,
   * the track owner first (the scene frames live there), then the object
   * event's — and MOMENT then PLACE filter it exactly as before. What the
   * rule asked to SEE is decided once, by the render, never by which stored
   * kind happened to land.
   */
  private async resolveAttachment(
    entry: NcOutboxEntry,
    freshness: NcStillFreshness = 'any',
    deadlineAt?: number,
  ): Promise<NcResolvedAttachment | null> {
    if (entry.payload.media === 'none') return null
    const subject = entry.payload.subject
    // D476: `subject.eventId` is always an OBJECT event id — see the note on
    // `NcDispatcherDeps.getMediaForOwner`. The scene frames live on the TRACK.
    const owners = stillOwnersOf(subject)
    // A delivered parcel is at rest: the frame to show is the one NEAREST the
    // delivery, whichever owner holds it. The track owner leads the ladder, and
    // its best frame can be minutes older than the delivery (the parcel in a
    // hand) — a package-event rule has no trigger-instant gate to refuse it.
    const parcelPool = isDeliveredParcel(subject)
      ? await this.withDeliveryRingFrame(
          entry,
          await this.deliveredParcelFrames(owners, subject),
          deadlineAt,
        )
      : null
    for (const owner of parcelPool !== null ? owners.slice(0, 1) : owners) {
      try {
        let ordered: MediaFileBytes[]
        if (parcelPool !== null) {
          ordered = parcelPool
        } else {
          // D694: an event id is a reusable rowid — read THIS record's generation.
          const files =
            owner.kind === 'object'
              ? await this.deps.getMediaForOwner(owner.kind, owner.id, eventMediaScopeOf(subject))
              : await this.deps.getMediaForOwner(owner.kind, owner.id)
          if (files.length === 0) continue
          // The ladder, flattened: every file whose kind the preference names, in
          // preference order and — within one kind — in the order the store
          // returned them.
          ordered = []
          for (const kind of cleanSourcePreference(owner.kind)) {
            for (const file of files) if (file.kind === kind) ordered.push(file)
          }
        }
        if (ordered.length === 0) continue
        // MOMENT first, then PLACE, then KIND. The age gate empties the pool
        // when nothing is about the trigger yet, which is what lets the poll
        // keep waiting instead of settling for a later frame.
        const inBand = this.narrowToTriggerInstant(entry, ordered, freshness)
        if (inBand.length === 0) continue
        const shortlist = await this.narrowToTriggerZone(entry, inBand, freshness)
        if (shortlist.length === 0) continue
        for (const file of shortlist) {
          const rendered = await this.stillOfFile(entry, file)
          if (rendered !== undefined) return rendered
        }
      } catch (err) {
        this.deps.logger.debug('attachment media read failed', {
          meta: { owner: owner.kind, ownerId: owner.id, error: String(err) },
        })
      }
    }
    return null
  }

  /**
   * One clean frame rendered by the row's picture mode. `undefined`: its bytes cannot be read, the
   * next frame is tried. `null`: the image stage drew nothing, and no other frame is tried.
   */
  private async stillOfFile(
    entry: NcOutboxEntry,
    file: MediaFileBytes,
  ): Promise<NcResolvedAttachment | null | undefined> {
    const bytes = decodeStillBytes(file.base64)
    if (bytes === null) return undefined
    const source: NcImageSource = {
      bytes,
      kind: file.kind,
      timestamp: file.timestamp,
      annotated: isAnnotatedSceneKind(file.kind),
    }
    const image = await this.imageStage.notificationImage({
      entry,
      source,
      camera: primaryImageCamera(entry.payload),
      withSubject: true,
      locale: this.texts.language,
    })
    if (image === null) return null
    return {
      ...stillOf(image, entry.payload.targetSettings?.debugTools === true ? source : undefined),
      takenAt: file.timestamp,
    }
  }
}

/** The attachment of a rendered still, with the clean frame it came from when the row needs it. */
function stillOf(image: NcRenderedImage, source: NcImageSource | undefined): NcResolvedAttachment {
  return {
    mediaType: 'image',
    bytes: image.bytes,
    mime: 'image/jpeg',
    name: image.name,
    ...(image.reason !== undefined ? { fallback: image.reason } : {}),
    ...(source !== undefined ? { reviewSource: source } : {}),
  }
}

function imageOf(still: NcGroupedTileStill): NcResolvedImage {
  return { mediaType: 'image', bytes: still.bytes, mime: still.mime, name: still.name }
}

/** The file name of a further camera's picture. */
function cameraPictureName(cameraId: number): string {
  return `camera-${String(cameraId)}.jpg`
}

/** The entry of the GIF still being made, for a phone that is itself the target of the row. */
function pendingOfTarget(
  { split, phones }: NcFootagePlan,
  promised: NcArtifactReservation | null,
  target: NcTargetRef,
): readonly NcNotificationAttachment[] {
  if (split.waits || promised === null || phones.get(target.id) !== 'pending') return []
  return split.early.includes(target.id) ? [pendingGif(promised)] : []
}

/** Whether a phone of this send is told the id of the GIF. */
function asksForPending({ split, phones }: NcFootagePlan): boolean {
  return split.early.some((id) => phones.get(id) === 'pending')
}

/** The files of a message the hub store holds no copy of. */
function bytesAlone(attachments: readonly NcMediaBytes[]): NcStoredAttachments {
  return {
    attachments: [...attachments],
    artifactIds: [],
    attachmentRecords: attachmentRecords(attachments),
  }
}

/** What a message told at once carries when no picture came by its deadline. */
const NO_PICTURE_IN_TIME: NcResolvedAttachments = {
  attachments: [],
  grouped: null,
  cameraPictures: 0,
  stillWaited: true,
}

/** The priority a row is sent with: the rule's own parameter wins. */
function priorityOf(entry: NcOutboxEntry): number {
  return clampPriority(paramNumber(entry.payload.params, 'priority') ?? entry.payload.priority)
}

/** The lists of the members that take one picture: theirs, then all the group carries but pictures. */
function singlePictureLists(
  single: NcSinglePicture | null,
  group: readonly NcNotificationAttachment[],
): NcMemberLists {
  if (single === null) return {}
  const list = [single.attachment, ...group.filter((a) => a.mediaType !== 'image')]
  return Object.fromEntries(single.memberIds.map((id) => [id, list] as const))
}

/** The finished notification with the debug still placed: on it, or on each member that gets one. */
function withDebugStill(
  notification: NcNotificationInput,
  still: NcNotificationAttachment | undefined,
  place: NcDebugStillPlan['place'] | null,
): NcNotificationInput {
  if (still === undefined || place === null) return notification
  const own = notification.attachments ?? []
  if (typeof place === 'string') {
    return { ...notification, attachments: [...placeDebugStill(own, still, place)] }
  }
  const members = Object.fromEntries(
    [...place].map(([id, where]) => {
      const { media, references } = memberListOf(notification.memberAttachments?.[id], own)
      return [id, [...placeDebugStill(media, still, where), ...references]] as const
    }),
  )
  return {
    ...notification,
    memberAttachments: { ...notification.memberAttachments, ...members },
  }
}

function withDebugWords(
  worded: NcNotificationInput,
  undrawnBody: string | undefined,
  { memberIds }: NcTargetRef,
): NcNotificationInput {
  if (undrawnBody === undefined) return worded
  return memberIds === undefined ? { ...worded, body: undrawnBody } : { ...worded, undrawnBody }
}

function reviewField(id: string | undefined): { readonly reviewSetId?: string } {
  return id === undefined ? {} : { reviewSetId: id }
}

/** The frozen content of a delivery, and whether it asks (a content that was not kept asks nothing). */
function askingContentField(
  entry: NcOutboxEntry,
  id: string | undefined,
): { readonly contentId?: string; readonly asks?: boolean } {
  if (id === undefined) return {}
  return { contentId: id, ...(asks(entry) ? { asks: true } : {}) }
}

/**
 * A push that asks, or carries choice buttons, does not leave before its delivery was handed to
 * the store (planning#1504): a hub that restarts right after the send must still know the
 * reference the phone answers on. The caller waits for such a push only; every other delivery is
 * written behind the send as before. The wait is bounded: a write that does not end in `waitMs`
 * is said once per delivery and the push leaves.
 */
async function storedBeforeSend(
  entry: NcOutboxEntry,
  index: NcDeliveryIndex,
  logger: IScopedLogger,
  waitMs: number,
): Promise<void> {
  if (await index.settledWithin(waitMs)) return
  logger.warn('a notification that asks or offers choices is sent before its delivery was stored', {
    tags: { deviceId: entry.deviceId },
    meta: { cause: 'index-write-not-ended', deliveryId: entry.id, waitMs },
  })
}

/** Whether the row's content carries a question. */
function asks(entry: NcOutboxEntry): boolean {
  return entry.payload.content?.ask !== undefined
}

/**
 * Whether the row offers choice buttons. Their tap is answered on the delivery like an answer,
 * so such a delivery is kept for its whole day and stored before the push leaves, as one that
 * asks. Read from the row, which is what a tap is judged against.
 */
function offersChoices(entry: NcOutboxEntry): boolean {
  return (raiseOf(entry)?.choices ?? []).length > 0
}

/** How long the push of a notification that asks waits for the delivery index write. */
export const ASK_INDEX_WRITE_WAIT_MS = 5_000

/** One delivery's ring frame: asked again after a miss until a deadline, kept once it lands. */
interface ParcelRingState {
  /** The time each purpose may spend. The frame and the cut in flight are everybody's. */
  readonly asks: Map<'picture' | 'review', ParcelRingAsk>
  frame: MediaFileBytes | null
  inFlight: Promise<MediaFileBytes | null> | null
  attempts: number
}

interface ParcelRingAsk {
  readonly deadlineAt: number
  /** The outbox attempt this deadline belongs to: a retried row earns a fresh one. */
  readonly round: number
}

// ── Template rendering ──────────────────────────────────────────────

/**
 * Map admin zone IDs to their display names for rendering only.
 *
 * Order follows `zoneIds` (the order the track visited them), not the zone
 * catalog. Every failure mode degrades to the ID rather than dropping the
 * zone: an unknown id, a blank name, a throwing lookup, or no lookup wired at
 * all. A body that silently loses a zone is worse than one that shows a UUID.
 */
export async function resolveZoneLabels(
  getZoneNames: NcDispatcherDeps['getZoneNames'],
  deviceId: number,
  zoneIds: readonly string[],
): Promise<readonly string[]> {
  if (zoneIds.length === 0) return []
  if (getZoneNames === undefined) return [...zoneIds]
  try {
    const zones = await getZoneNames(deviceId)
    const byId = new Map(zones.map((z) => [z.id, z.name]))
    return zoneIds.map((id) => {
      const name = byId.get(id)
      return name !== undefined && name.trim().length > 0 ? name : id
    })
  } catch {
    // Rendering must never fail a send — the ids are still true, just ugly.
    return [...zoneIds]
  }
}

/** `{{confidence}}` as a whole percent, or empty when nothing measured one. */
function percentOf(confidence: number | undefined): string {
  return confidence !== undefined ? `${Math.round(confidence * 100)}%` : ''
}

/** What `{{device}}` renders on a system row that names no device. */
export const NC_DEVICELESS_CAMERA_NAME = 'system'

/**
 * The name `{{device}}` renders for a row — the ONE derivation, shared by the
 * dispatcher and the template-variable parity spec.
 *
 * A system row that names no device (a node, a backup, an update) renders the
 * filler {@link NC_DEVICELESS_CAMERA_NAME}: there is no camera to name, which
 * is why the catalog offers `{{device}}` on a system rule only for the kinds
 * that carry a device (template-vars.ts). Everything else asks the directory,
 * and falls back to the localized unnamed label when it cannot answer — never the id.
 */
export async function notificationDeviceName(
  entry: NcOutboxEntry,
  getDeviceName: NcDispatcherDeps['getDeviceName'],
  language: NcLanguage,
  /** The directory's current name, asked only when `getDeviceName` has none. */
  directoryName?: (deviceId: number) => string | undefined,
): Promise<string> {
  const subject = entry.payload.subject
  const systemEvent = subject.systemEvent
  if (systemEvent !== undefined && systemEvent.deviceId === undefined) {
    return NC_DEVICELESS_CAMERA_NAME
  }
  const displayDeviceId = systemEvent?.deviceId ?? subject.deviceId
  return resolveDeviceDisplayName(displayDeviceId, getDeviceName, language, directoryName)
}

/**
 * The name a person reads. `fetched` is the directory-less lookup; the identity
 * adds the type. A numeric id or the `camera <id>` fallback stays bare.
 */
function presentedDeviceName(
  fetched: string,
  deviceId: number,
  identity: NcDeviceIdentity | undefined,
  language: NcLanguage,
): string {
  if (identity === undefined || fetched === genericDeviceName(language)) return fetched
  const named = identity.name.trim()
  const name = isBareDeviceFallback(fetched, deviceId) && named.length > 0 ? named : fetched
  if (isBareDeviceFallback(name, deviceId)) return name
  return deviceDisplayLabel({ ...identity, name }, deviceId, language)
}

function isBareDeviceFallback(name: string, deviceId: number): boolean {
  return name === String(deviceId) || name === `camera ${deviceId}` || name === `Camera ${deviceId}`
}

/** The distinct member classes of a v2 grouped row, in member order; empty for any other. */
function groupMemberClasses(entry: NcOutboxEntry): readonly string[] {
  const view = readOutboxGroup(entry.payload.group)
  if (view === undefined || view.legacy) return []
  return [...new Set(view.members.map((m) => m.className))]
}

/** Class composition of a group, busiest classes in first-seen order. */
function classCounts(
  members: readonly { readonly className: string }[],
): readonly { readonly className: string; readonly count: number }[] {
  const counts = new Map<string, number>()
  for (const m of members) counts.set(m.className, (counts.get(m.className) ?? 0) + 1)
  return [...counts].map(([className, count]) => ({ className, count }))
}

/**
 * The variable map ONE render pass sees: scalars, then the composites built
 * from them, then the params a system-event row froze at intake.
 *
 * The three groups are layered in that order deliberately. A composite
 * (`{{subject}}`, `{{inZones}}`, `{{op}}`) is a finished phrase and must not be
 * visible to the fragments it was built from — that is the depth bound, and it
 * is enforced by `text-compose.ts` never being handed this map. The frozen
 * params go last because they are the row's own truth about a system event and
 * outrank the live vocabulary for exactly those names.
 */
/** Intake-only keys (body variant selection, the frozen command action id) — not operator template vars (D934). */
function systemEventParamsForTemplate(
  params: Readonly<Record<string, string>> | undefined,
): Record<string, string> {
  if (params === undefined) return {}
  const {
    form: _form,
    attention: _attention,
    actionId: _actionId,
    itemKey: _itemKey,
    [DRAIN_ETA_AT_PARAM]: _etaAtMs,
    ...rest
  } = params
  return Object.fromEntries(
    Object.entries(rest).filter(([name]) => !KEYED_LABEL_RESERVED_PARAMS.includes(name)),
  )
}

/** `still open` / `still closed`, from the kind frozen on the row; empty when nobody worded it. */
function dwellStateWording(
  texts: NcTextCatalog,
  kind: string,
  state: 'raised' | 'cleared',
): string {
  const key = `sensor.dwell.${kind}.${state}`
  return texts.has(key) ? texts.text({ key, vars: {} }).trim() : ''
}

const NO_DWELL_VARS = { heldFor: '', since: '', repeat: '' } as const

/** `{{heldFor}}`, `{{since}}`, `{{repeat}}` of a dwell row. */
function dwellVars(
  texts: NcTextCatalog,
  dwell: NcSensorDwellFact | undefined,
  timeZone: string | undefined,
): Readonly<Record<'heldFor' | 'since' | 'repeat', string>> {
  if (dwell === undefined) return NO_DWELL_VARS
  const held = durationText(texts, dwell.heldMs)
  return {
    heldFor: held === '' ? texts.text({ key: 'sensor.dwell.lessThanMinute', vars: {} }) : held,
    since: ncClockText(texts.language, dwell.sinceMs, timeZone),
    repeat: dwell.phase === 'repeat' ? String(dwell.n) : '',
  }
}

export function buildTemplateVars(
  texts: NcTextCatalog,
  entry: NcOutboxEntry,
  deviceName: string,
  zoneLabels: readonly string[],
  timeZone?: string,
  cycle?: NcApplianceCycleFacts,
  /** The name with its translated type; absent leaves `{{deviceLabel}}` on the bare name. */
  deviceLabel?: string,
  /** When the text leaves, for the days it counts from; a row that left keeps that moment. */
  nowMs: number = entry.updatedAt,
): Readonly<Record<string, string>> {
  const subject = entry.payload.subject
  const occupancy = subject.occupancy
  const systemEvent = subject.systemEvent
  // THE COMBINED ALARM ROW speaks the triggering rule's detection vocabulary,
  // not the panel's: its body is `detection.body`, and every variable that
  // sentence reads comes off the fire ref frozen at intake. Without this the
  // composite `{{subject}}` falls through to the system event's DEDUP SLOT and
  // the operator is sent "alarm:42 su Front door" at three in the morning.
  //
  // Gated on the class, exactly like the intake's key selection: a fire ref
  // without one (a device-event match, or any row enqueued before this deploy)
  // still carries the alarm's own frozen sentence, which needs the slot.
  const detection =
    systemEvent?.alarmSource?.className !== undefined ? systemEvent.alarmSource : undefined
  const group = readOutboxGroup(entry.payload.group)
  // Placeholders that are human-readable names stay lowercase in the body;
  // identity / plate labels are NOT passed through here (they ride `subject`).
  const locale = texts.language
  const cameraName = deviceName.toLocaleLowerCase(locale)
  const zonesLower = zoneLabels.map((z) => z.toLocaleLowerCase(locale))
  const occupancyPlace = occupancyPlaceOf(entry, deviceName, zoneLabels)
  const vars: Readonly<Record<string, string>> = {
    device: cameraName,
    // `subject.className` is a REQUIRED field even on a plain system event,
    // where the enqueue path fills it with the literal filler `'event'`
    // (index.ts) — never a real detected class. `{{class}}` must stay empty
    // there, or the catalog would have to advertise a variable whose only
    // possible value on that kind is a word nobody chose. A COMBINED alarm
    // row is unaffected: `detection` (the triggering rule's own class) wins
    // first, exactly as it already did.
    // Wire id vs human label — always both. `{{class}}` stays the raw
    // vocabulary the rule matched; `{{classLabel}}` is EVENT_KIND_LABELS in
    // the hub language, lowercased for NC (viewer keeps Title Case). Empty
    // class ⇒ empty label, so a system row never invents a noun.
    class: detection?.className ?? (systemEvent !== undefined ? '' : subject.className),
    classLabel: (() => {
      const wire = detection?.className ?? (systemEvent !== undefined ? '' : subject.className)
      return wire.length === 0
        ? ''
        : eventKindLabel(wire, locale, frameworkCatalogLookup(locale)).toLocaleLowerCase(locale)
    })(),
    label: detection?.label ?? subject.label ?? '',
    zones: zonesLower.join(', '),
    // COMPOSITES — rendered from their own fragment keys, injected here as
    // plain strings. `renderTemplate` never re-scans a replacement, so these
    // cannot start a second substitution round however they were worded.
    subject:
      detection?.className !== undefined
        ? ncSubjectText(texts, {
            className: detection.className,
            ...(detection.label !== undefined ? { label: detection.label } : {}),
          })
        : // A GROUPED row speaks for several subjects: "Bob, Dave e 1
          // altra persona". Composed, never concatenated — the names, the
          // plurals and the conjunction are all the catalog's.
          //
          // It sits BELOW the combined-alarm branch on purpose: an alarm row
          // speaks the triggering rule's vocabulary about ONE detection, and a
          // group has nothing to add to a panel going off. Gated on the system event
          // too: an alarm row's group (D705) is its PICTURE, and a classless source
          // (a sensor) keeps the alarm's own subject rather than "2 events".
          ((systemEvent === undefined && group !== undefined && group.members.length > 1
            ? ncGroupSubjectText(texts, { members: group.members })
            : undefined) ??
          systemEvent?.subject ??
          ncSubjectText(texts, {
            className: subject.className,
            ...(subject.label !== undefined ? { label: subject.label } : {}),
            ...(subject.labelKind !== undefined ? { labelKind: subject.labelKind } : {}),
          })),
    // `{{detectionSummary}}` — the class composition of a group, so an operator
    // can word their own template as "3 persone su {{device}}" if they prefer
    // the count to the names. Empty on every ungrouped row, like every other
    // variable that has nothing to say.
    detectionSummary:
      group !== undefined && group.members.length > 1
        ? ncDetectionSummary(texts, classCounts(group.members))
        : '',
    inZones: ncInZonesText(texts, zonesLower),
    // OCCUPANCY scope: a frame-scoped edge carries no zone name, and the camera
    // stands in for it so the body never starts blank (the `{{zone}}` VAR still
    // renders empty there, per the missing-var rule). GATED on occupancy being
    // present — `deviceName` is always truthy, so an unconditional fallback
    // would put the camera name behind `{{scope}}` on every OTHER kind too,
    // duplicating `{{device}}` under a name the catalog reserves for occupancy.
    scope: occupancy !== undefined ? (occupancy.zone?.toLocaleLowerCase(locale) ?? cameraName) : '',
    // OCCUPANCY: the admin `zones` array is deliberately EMPTY on an occupancy
    // subject (zone scoping lives inside the condition), so the zone name comes
    // off the frozen edge. A frame-scoped edge carries none → renders empty.
    zone: (occupancy?.zone ?? zoneLabels[0] ?? '').toLocaleLowerCase(locale),
    confidence: percentOf(detection?.confidence ?? subject.confidence),
    time: ncClockText(texts.language, subject.timestamp, timeZone),
    // SOUND — what was heard. Empty on every other row, per the missing-var rule.
    sounds: subject.audio?.labels.join(', ') ?? '',
    hitPercent:
      subject.audio?.hitPercent !== undefined ? `${Math.round(subject.audio.hitPercent)}` : '',
    db: subject.audio?.peakDbfs !== undefined ? `${Math.round(subject.audio.peakDbfs)}` : '',
    // DEVICE-EVENT — the device's own token for what happened.
    eventType: subject.eventType ?? '',
    // DEVICE-EVENT — the sensor's own name, frozen at enqueue.
    sensor: subject.sensor?.name ?? '',
    // DEVICE-EVENT — the state it moved to, in this catalog's language.
    // A row enqueued before the token was frozen still reads a short press
    // off `eventType` (`press` → pressed).
    sensorState:
      subject.sensorDwell !== undefined
        ? dwellStateWording(texts, subject.className, subject.sensorDwell.state)
        : localizedSensorState(
            texts,
            subject.sensorState ?? sensorStateToken(undefined, subject.eventType),
            subject.className,
          ),
    // A LOCK edge: who operated it and how; empty when it named nobody.
    ...lockPrincipalVars(texts, subject.lockPrincipal),
    openedBy: openedByText(texts, subject.lockOpener),
    // A sensor DWELL (planning#1145): how long it held, since when, which repeat.
    // Empty on every other row, per the missing-var rule.
    ...dwellVars(texts, subject.sensorDwell, timeZone),
    // A FINISHED appliance cycle: duration / energy and their sentence
    // fragments; empty on every other row, per the missing-var rule.
    ...(cycle !== undefined ? ncApplianceCycleVars(texts, cycle) : NC_EMPTY_CYCLE_VARS),
    rule: entry.payload.ruleName,
    // Default detection title: who, then where. The noun stays lowercase; the
    // place keeps the name the operator stored. `renderRowTitle` capitalises
    // the catalog title's first letter.
    // Empty on a system row: the title key is the event's own, and a headline
    // built from the filler class would be a variable that kind never declared.
    headline:
      systemEvent !== undefined
        ? ''
        : occupancy !== undefined
          ? occupancyHeadline(texts, occupancyPlace, occupancy.occupied)
          : ncEventHeadline(
              ncTitleNoun(texts, {
                className: subject.className,
                ...(subject.label !== undefined ? { label: subject.label } : {}),
                ...(group !== undefined && group.members.length > 1
                  ? { groupSubject: ncGroupSubjectText(texts, { members: group.members }) }
                  : {}),
                systemEvent: false,
              }),
              ncTitlePlace(
                deviceName === NC_DEVICELESS_CAMERA_NAME ? '' : deviceName,
                zoneLabels[0],
              ),
            ),
    // The CONFIRMED observed count at the edge vs the rule's configured
    // capacity — two different numbers. Empty on every non-occupancy row.
    // Occupancy's confirmed count, or — on a grouped row — how many subjects
    // the notification is about. They cannot both be present: an occupancy edge
    // carries no track and is therefore never a group member.
    count:
      occupancy !== undefined
        ? `${occupancy.count}`
        : group !== undefined && group.members.length > 1
          ? `${group.members.length}`
          : '',
    capacity: occupancy !== undefined ? `${occupancy.capacity}` : '',
    op: occupancy !== undefined ? ncOccupancyOp(texts, occupancy.occupied) : '',
    occupancySummary:
      occupancy !== undefined ? occupancyText(texts, occupancyFacts(occupancy, subject)) : '',
    // A STATE SUMMARY (D647) is about every kind of its rule at once — no one
    // kind is its event, so the variable is empty on it.
    eventKind:
      systemEvent === undefined || isStateSummaryData(systemEvent.data) ? '' : systemEvent.kind,
    node: systemEvent?.nodeId ?? '',
    package: systemEvent?.packageName ?? '',
    currentVersion:
      typeof systemEvent?.data['currentVersion'] === 'string'
        ? systemEvent.data['currentVersion']
        : '',
    latestVersion:
      typeof systemEvent?.data['latestVersion'] === 'string'
        ? systemEvent.data['latestVersion']
        : '',
    // IN-FLIGHT ROW RESCUE. A system row enqueued before the catalog started
    // naming devices froze `{{deviceId}}` and nothing else, and the sentence it
    // will now be rendered with asks for `{{deviceName}}` — a missing var
    // renders EMPTY by design, so that row would drain as "La camera  è
    // offline". The name is the one resolved for this render (the directory's
    // current name, else the localized unnamed label — never the id).
    // Overridden below by a row that froze a real name.
    ...(systemEvent?.deviceId !== undefined ? { deviceName } : {}),
    // Same rescue for a node sentence: rows frozen before `{{nodeName}}`
    // existed carry only the id, which is also the name of last resort.
    ...(systemEvent?.nodeId !== undefined && NODE_NAME_KINDS.has(systemEvent.kind)
      ? { nodeName: systemEvent.nodeId }
      : {}),
    // FROZEN at intake, last word on the names it carries: a system event's
    // sentence is about the state of the world at the moment it happened, and
    // the live vocabulary would be answering a different question by the time a
    // held row drains. Absent on every row enqueued before this deploy, and on
    // every row that is not a system event.
    ...(systemEvent?.alarmSource !== undefined
      ? { changes: alarmChangesText(texts, systemEvent.alarmSource, systemEvent.alarmFollowers) }
      : {}),
    ...systemEventParamsForTemplate(systemEvent?.textParams),
    ...localizedRowParams(texts, systemEvent?.textParams),
    ...localizedDrainEstimate(texts, systemEvent?.textParams, { nowMs, timeZone }),
    // Per node, in the reader's language. A row queued without its facts keeps the list it froze.
    ...updateListParam(texts, systemEvent?.updates),
    ...commandActionLabel(texts, systemEvent?.textParams?.['actionId']),
    ...(deviceLabel !== undefined ? { deviceLabel } : {}),
    // After the frozen params: the type word follows the language the catalog
    // is rendering in, while `deviceName` stays the bare name frozen at intake.
    ...deviceLabelParam(systemEvent, texts.language, deviceName),
  }
  if (occupancy === undefined || occupancyPlace === '') return vars
  // A title somebody worded may not say where it is: then the summary does. Among other words of the
  // author it is only the summary: they say the place where they want it.
  const alone = bodyOverContent(texts, entry, bodyKeyFor(texts, entry)) === 'list'
  return !alone || saysPlace(renderRowTitle(texts, entry, vars), occupancyPlace, locale)
    ? vars
    : {
        ...vars,
        occupancySummary: occupancyText(texts, occupancyFacts(occupancy, subject), occupancyPlace),
      }
}

/** Where an occupancy change is, as its title names it: the zone, else the camera, else nothing. */
function occupancyPlaceOf(
  { payload }: NcOutboxEntry,
  deviceName: string,
  zoneLabels: readonly string[],
): string {
  const { occupancy } = payload.subject
  if (occupancy === undefined) return ''
  const camera = deviceName === NC_DEVICELESS_CAMERA_NAME ? '' : deviceName
  return ncTitlePlace(camera, occupancy.zone ?? zoneLabels[0])
}

/**
 * `{{deviceLabel}}` for a system row. A row with no device contributes nothing.
 * A row whose type is unknown, generic or a container keeps the bare name, so
 * a template that asks for the label never renders a hole.
 */
function deviceLabelParam(
  systemEvent: NcSystemEventSubject | undefined,
  language: NcLanguage,
  /** The name resolved for this render: the directory's, or the generic label. */
  resolvedName: string,
): Readonly<Record<string, string>> {
  const deviceId = systemEvent?.deviceId
  if (deviceId === undefined) return {}
  // A row's frozen name is its last word; the name resolved now only fills a
  // row that froze none (or froze the bare id an older intake wrote).
  const frozen = systemEvent?.textParams?.['deviceName']
  const frozenUsable =
    frozen !== undefined && frozen.trim().length > 0 && frozen !== String(deviceId)
  const currentName =
    frozenUsable || resolvedName === genericDeviceName(language) ? undefined : resolvedName
  return {
    deviceLabel: frozenDeviceLabel(
      deviceId,
      systemEvent?.deviceType,
      systemEvent?.textParams?.['deviceName'],
      language,
      systemEvent?.textParams?.['deviceParentName'],
      currentName,
    ),
  }
}

/**
 * `{{actionLabel}}` of a `device-command` row (D1022): the vocabulary action's
 * label in the language this row is rendered in. Intake froze only the action
 * id, so the words follow the catalog language, not the intake's.
 */
function commandActionLabel(
  texts: NcTextCatalog,
  actionId: string | undefined,
): Record<string, string> {
  if (actionId === undefined) return {}
  const label = commandLabelOfId(actionId)
  return label === undefined
    ? {}
    : {
        // A forked addon cannot reach the hub's registry: it reads the catalog files itself.
        actionLabel: vocabTextFor(texts.language, frameworkCatalogLookup(texts.language)).text(
          label,
        ),
      }
}

/**
 * `{{changes}}` of the combined alarm body: what each sensor of the incident did, in
 * arrival order and one phrase per device — "Laundry lock unlocked". The phrase is a
 * catalog key per kind and state (`alarm.change.<kind>.<state>`), then per state
 * (`alarm.change.<state>`), then the bare name: a state nobody worded never drops the device.
 */
function alarmChangesText(
  texts: NcTextCatalog,
  source: NcRuleFireRef,
  followers: readonly NcRuleFireRef[] | undefined,
): string {
  const phrases: string[] = []
  for (const ref of [source, ...(followers ?? [])]) {
    const change = ref.sensorChange
    if (change === undefined) continue
    const key = [
      `alarm.change.${change.kind}.${change.state}`,
      `alarm.change.${change.state}`,
    ].find((candidate) => texts.has(candidate))
    const phrase =
      key === undefined ? change.name : texts.text({ key, vars: { device: change.name } })
    if (!phrases.includes(phrase)) phrases.push(phrase)
  }
  return phrases.join(', ')
}

/** The closed text of a row that froze one, under the title it is sent with. */
function closedField(
  { payload }: NcOutboxEntry,
  title: string | undefined,
): Pick<NcNotificationInput, 'closed'> {
  return payload.closed === undefined
    ? {}
    : { closed: closedNotificationText(title, payload.closed) }
}

/**
 * Which catalog key supplies the DEFAULT body for a row.
 *
 * A system event names its own at intake (the variant selection — profiled or
 * not, agent or worker, on a node or not — happens where the data is, so the
 * catalog stays a flat list of finished sentences). Everything else is
 * occupancy, a closed visit, or a plain detection.
 */
function bodyKeyFor(texts: NcTextCatalog, entry: NcOutboxEntry): string {
  const subject = entry.payload.subject
  if (subject.sensorDwell !== undefined) {
    return subject.sensorDwell.phase === 'end' ? 'sensor.dwell.end.body' : 'sensor.dwell.body'
  }
  // A system-event row without a key is a PRE-CATALOG row. The empty key
  // resolves to nothing, which is exactly what sends `renderText` to the
  // sentence frozen on the row — a system row must never borrow the detection
  // default, which would deliver the rule's name in place of the event.
  if (subject.systemEvent !== undefined) return systemBodyKey(texts, subject.systemEvent) ?? ''
  if (subject.occupancy !== undefined) return OCCUPANCY_BODY_KEY
  if (subject.applianceCycle !== undefined) return 'appliance.finished.body'
  // A parcel has two halves and they are not the same news. Without this the
  // pick-up rendered word-for-word as the delivery, so the operator read one
  // parcel notified twice. A row with no phase is PRE-CATALOG — it keeps the
  // detection default it was enqueued under.
  if (subject.packagePhase === 'delivered' && subject.packagePossible === true) {
    return 'package.delivered.possible.body'
  }
  if (subject.packagePhase !== undefined) return `package.${subject.packagePhase}.body`
  return entry.recordKind === 'track-end' ? 'detection.body.trackEnd' : 'detection.body'
}

/** A per-section state-summary row's section, as the tap mapping reads it (D708). */
function summarySectionOf(data: Readonly<Record<string, unknown>>): {
  readonly summarySection?: string
} {
  const section = data['section']
  return isStateSummaryData(data) && typeof section === 'string' ? { summarySection: section } : {}
}

/** One text of a row: the authored template, else the catalog key, else the frozen words. */
export interface NcRowTextInput {
  readonly template?: string
  readonly key: string
  readonly vars: Readonly<Record<string, string>>
  readonly count?: number
  readonly frozen?: string
}

/**
 * The one render recipe. A key that resolves wins over the frozen words, so a
 * re-worded catalog reaches an old row too; a key nothing carries falls back
 * to the words the row was born with rather than to nothing.
 */
function renderRowText(texts: NcTextCatalog, input: NcRowTextInput): string {
  const fromTemplate = renderTemplate(input.template, input.vars)
  if (fromTemplate !== null) return fromTemplate
  if (texts.has(input.key)) {
    return texts.text({
      key: input.key,
      vars: input.vars,
      ...(input.count !== undefined ? { count: input.count } : {}),
    })
  }
  return input.frozen ?? ''
}

/**
 * The TITLE a row is sent with — the dispatcher's and history's one recipe
 * (D708: history rendered `{{rule}}: {{summaryCount}}` from the frozen params
 * alone and showed ": 17" for a summary the phone titled "Stato: 17").
 *
 * D706: an alarm rule's push during an intrusion is titled with WHERE, never
 * with the rule's name or its authored title — the title is the one line a
 * lock screen keeps.
 */
export function renderRowTitle(
  texts: NcTextCatalog,
  entry: NcOutboxEntry,
  vars: Readonly<Record<string, string>>,
): string {
  const systemEvent = entry.payload.subject.systemEvent
  const intrusion = entry.payload.alarmIntrusion
  const count = systemEvent?.textCount
  const rendered = renderRowText(texts, {
    template: intrusion !== undefined ? undefined : titleTemplateOf(entry),
    key: titleKeyFor(texts, entry),
    vars: intrusion !== undefined ? { ...vars, locations: intrusion.locations.join(', ') } : vars,
    ...(count !== undefined ? { count } : {}),
    frozen: systemEvent?.title ?? entry.payload.ruleName,
  })
  return finishCatalogTitle(texts, entry, rendered, vars)
}

/**
 * The TEMPLATE a row's title is rendered from: the rule's authored title, else —
 * on a scheduled STATE SUMMARY only (planning#1256) — the rule's name when it
 * carries placeholders ("Sostituire {{item}}"), so the operator's one wording
 * titles the summary as it does the instant send. A plain name keeps the
 * catalog's "Consumabili: 1"; an instant send never reads the name as a template,
 * and a grouped burst (no `{{item}}`) keeps its catalog title.
 */
function titleTemplateOf(entry: NcOutboxEntry): string | undefined {
  const authored = entry.payload.template?.title
  if (authored !== undefined && authored.trim().length > 0) return authored
  const systemEvent = entry.payload.subject.systemEvent
  if (systemEvent === undefined || !isStateSummaryData(systemEvent.data)) return authored
  if (systemEvent.data['groupWindow'] === true) return authored
  return templatePlaceholders(entry.payload.ruleName).length > 0 ? entry.payload.ruleName : authored
}

/** Online/offline titles are "<device> <state>". A blank name is not a title. */
const DEVICE_PRESENCE_TITLE_KEYS: ReadonlySet<string> = new Set([
  'system.device-online.title',
  'system.device-offline.title',
  'system.camera-online.title',
  'system.camera-offline.title',
])

/**
 * Catalog titles are trimmed. A sensor with no name, an online/offline row
 * with no device name, and a title that rendered blank all keep the rule
 * name. An operator title is returned as written. Detection and appliance
 * catalog titles still capitalise their first letter.
 */
function finishCatalogTitle(
  texts: NcTextCatalog,
  entry: NcOutboxEntry,
  rendered: string,
  vars: Readonly<Record<string, string>>,
): string {
  const intrusion = entry.payload.alarmIntrusion !== undefined
  const authoredTitle = titleTemplateOf(entry)
  const authored = !intrusion && authoredTitle !== undefined && authoredTitle.trim().length > 0
  if (authored) return rendered
  const sensorName = entry.payload.subject.sensor?.name.trim() ?? ''
  if (!intrusion && entry.payload.subject.sensor !== undefined && sensorName.length === 0) {
    return entry.payload.ruleName
  }
  const key = titleKeyFor(texts, entry)
  if (DEVICE_PRESENCE_TITLE_KEYS.has(key) && (vars['deviceName'] ?? '').trim().length === 0) {
    return entry.payload.ruleName
  }
  const trimmed = rendered.trim()
  if (trimmed.length === 0) return entry.payload.ruleName
  const catalogOwn = key === 'appliance.finished.title' || key === 'detection.title'
  return catalogOwn ? ncSentenceCaseBody(trimmed) : trimmed
}

/** The default TITLE key — same shape, same pre-catalog reasoning. */
function titleKeyFor(texts: NcTextCatalog, entry: NcOutboxEntry): string {
  const systemEvent = entry.payload.subject.systemEvent
  if (entry.payload.subject.sensorDwell?.phase === 'end') return 'sensor.dwell.end.title'
  if (systemEvent !== undefined) return systemTitleKey(texts, systemEvent) ?? ''
  if (entry.payload.subject.applianceCycle !== undefined) return 'appliance.finished.title'
  // D706: an alarm rule's push during the entry delay or after the trigger.
  if (entry.payload.alarmIntrusion !== undefined) return 'alarm.intrusion.title'
  // The rule's own name titles a detection, and for a parcel that name is
  // written for the DELIVERY ("Consegna pacco") — reusing it on the pick-up is
  // what made the second notification unreadable as a pick-up at all.
  const packagePhase = entry.payload.subject.packagePhase
  if (packagePhase === 'delivered' && entry.payload.subject.packagePossible === true) {
    return 'package.delivered.possible.title'
  }
  if (packagePhase !== undefined) return `package.${packagePhase}.title`
  // A lock's opening says who or what opened it (planning#1683).
  const opener = entry.payload.subject.lockOpener
  if (opener !== undefined) return lockOpenedTitleKey(opener)
  // A sensor row is titled with the SENSOR, not the rule (nor its camera).
  if (entry.payload.subject.sensor !== undefined) return 'sensor.title'
  return 'detection.title'
}

/**
 * THE picture this send is about to carry, as the analyst's frame list.
 *
 * BYTES, specifically — the confirm gate's rule, for the same reason: an
 * attachment may be a URL the centre never held (the timelapse artifact shape),
 * and a model cannot look at a link. Empty when the notification ships
 * text-only, which is what SKIPS the pass.
 */
/** The suppressed mark of a raised row a gate silenced; nothing for any other row. */
function raiseSuppressed(entry: NcOutboxEntry, why: NcRaiseSuppressed): NcRaiseSuppressedMark {
  return isRaiseRow(entry) ? { suppressed: why } : {}
}

/** The notification with the frame its drawn picture was made from, where that is known. */
function withCleanPicture(built: NcBuiltNotification): NcBuiltNotification {
  const clean = built.reviewSource
  if (clean === undefined || clean.annotated) return built
  const attachments = built.notification.attachments?.map((attachment) =>
    attachment.mediaType === 'image'
      ? { ...attachment, bytes: new Uint8Array(clean.bytes) }
      : attachment,
  )
  return { ...built, notification: { ...built.notification, attachments } }
}

function shippedFrames(notification: NcNotificationInput): readonly NcRuleAiFrame[] {
  const image = notification.attachments?.find(
    (a) => a.mediaType === 'image' && a.bytes !== undefined && a.bytes.byteLength > 0,
  )
  const bytes = image?.bytes
  if (bytes === undefined) return []
  return [{ bytes, mime: image?.mime ?? 'image/jpeg' }]
}

// ── What the delivered line reports ─────────────────────────────────

/** The kinds that actually left, in the order the notification carries them. */
function attachedKinds(
  attachments: ReadonlyArray<NcNotificationAttachment> | undefined,
): readonly NcAttachmentKindLabel[] {
  const kinds: NcAttachmentKindLabel[] = []
  for (const a of attachments ?? []) {
    // The controls reference is a link, not something the rule "asked for" in the delivered line.
    if (a.mediaType === 'controls-grant') continue
    kinds.push(
      a.mediaType === 'image' ? 'still' : a.mediaType === 'live-grant' ? 'live' : a.mediaType,
    )
  }
  return kinds
}

/**
 * What the RULE asked for and this delivery did not carry.
 *
 * Read off the frozen payload, not off any in-flight state: the row says what
 * the operator configured, so the difference is exactly the promise that was
 * not kept. Empty is the normal case and is omitted from the line entirely.
 */
function droppedKinds(
  entry: NcOutboxEntry,
  shipped: readonly NcAttachmentKindLabel[],
): readonly NcAttachmentKindLabel[] {
  const wanted: NcAttachmentKindLabel[] = []
  if (entry.payload.media !== 'none') wanted.push('still')
  if (entry.payload.mediaGif === true) wanted.push('gif')
  if (entry.payload.mediaClip === true) wanted.push('video')
  if (entry.payload.mediaAudio === true) wanted.push('audio')
  if (entry.payload.mediaLive === true) wanted.push('live')
  return wanted.filter((kind) => !shipped.includes(kind))
}

// ── Per-target passthrough params ───────────────────────────────────

interface RecognizedParams {
  readonly level?: string
  readonly sound?: string
  readonly clickUrl?: string
  readonly ttl?: number
}

function pickParams(params: Readonly<Record<string, unknown>> | undefined): RecognizedParams {
  if (params === undefined) return {}
  const out: { level?: string; sound?: string; clickUrl?: string; ttl?: number } = {}
  if (typeof params['level'] === 'string') out.level = params['level']
  if (typeof params['sound'] === 'string') out.sound = params['sound']
  if (typeof params['clickUrl'] === 'string') out.clickUrl = params['clickUrl']
  if (typeof params['ttl'] === 'number' && Number.isFinite(params['ttl'])) out.ttl = params['ttl']
  return out
}

function paramNumber(
  params: Readonly<Record<string, unknown>> | undefined,
  key: string,
): number | undefined {
  const v = params?.[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

function clampPriority(priority: number): number {
  return Math.max(1, Math.min(5, Math.round(priority)))
}

/**
 * A copy backed by its own `ArrayBuffer`.
 *
 * The attachment types demand `Uint8Array<ArrayBuffer>`, and a view handed over
 * by an assembler may sit on a shared buffer. Copying is cheap next to the
 * encode that produced it and removes a whole class of aliasing question.
 */
function copyBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(bytes.byteLength)
  out.set(bytes)
  return out
}

/** Who may hold a row's stored frames, in the ladder's order. */
function stillOwnersOf(
  subject: NcOutboxPayload['subject'],
): ReadonlyArray<{ readonly kind: 'object' | 'track'; readonly id: string }> {
  return [
    ...(subject.trackId === undefined ? [] : [{ kind: 'track' as const, id: subject.trackId }]),
    ...(subject.eventId === undefined ? [] : [{ kind: 'object' as const, id: subject.eventId }]),
  ]
}

/** A delivered package row: its parcel is at rest, so its picture is chosen by nearness to the look. */
function isDeliveredParcel(subject: NcOutboxPayload['subject']): boolean {
  return subject.packagePhase === 'delivered'
}

/** One still attachment as `resolveAttachments` builds it. */
interface NcResolvedImage {
  readonly mediaType: 'image'
  readonly bytes: Uint8Array<ArrayBuffer>
  readonly mime: string
  readonly name: string
}

/**
 * A stored file's base64 as bytes backed by their OWN `ArrayBuffer`, or `null`
 * when it decodes to nothing (a blank picture is never a picture).
 *
 * The copy is the point: a pooled `Buffer` view throws `Trying to deserialize
 * unknown typed array` on the far side of a transport, and the attachment and
 * frame types both demand `Uint8Array<ArrayBuffer>`.
 */
function decodeStillBytes(base64: string): Uint8Array<ArrayBuffer> | null {
  const raw = Buffer.from(base64, 'base64')
  return raw.byteLength === 0 ? null : copyBytes(raw)
}

const ADDON_PAYLOAD_PREFIX = 'payload_'

/** The frozen payload of an `addon-event` row (prefix stripped), or undefined for any other row. */
function addonEventPayloadOf(entry: NcOutboxEntry): Readonly<Record<string, string>> | undefined {
  const systemEvent = entry.payload.subject.systemEvent
  if (systemEvent === undefined || systemEvent.kind !== 'addon-event') return undefined
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(systemEvent.textParams ?? {})) {
    if (key.startsWith(ADDON_PAYLOAD_PREFIX)) out[key.slice(ADDON_PAYLOAD_PREFIX.length)] = value
  }
  return out
}

/**
 * The tap link as it may be logged: `none`, or origin + path with the query and
 * fragment removed (a signed query must never reach a log line).
 */
function tapTrace(clickUrl: string | undefined): string {
  if (clickUrl === undefined || clickUrl === '') return 'none'
  try {
    const url = new URL(clickUrl)
    return `${url.origin}${url.pathname}`
  } catch {
    return 'unparseable'
  }
}

/** Why the default tap came out null: no source wired, or the ladder answered null. */
function tapAbsenceReason(hasPublicUrlSource: boolean, isSystemEvent: boolean): string {
  if (!hasPublicUrlSource) return 'no-public-url-source'
  return isSystemEvent ? 'system-event-without-destination-or-base' : 'viewer-link-null'
}

/** A link as it may be logged: the query string and fragment carry tokens, so they are cut. */
function linkWithoutQuery(link: string): string {
  return link.split(/[?#]/)[0] ?? ''
}
