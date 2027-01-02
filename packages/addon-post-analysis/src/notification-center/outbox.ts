/**
 * NcOutbox — the durable delivery outbox of the Notification Center (D8:
 * a missed notification is a bug, so the trigger→delivery handoff is a
 * persisted row, never a bus event).
 *
 * State machine (per row):
 *
 *   enqueue ──▶ pending ──deliver ok──────────────▶ sent          (terminal)
 *                  │
 *                  ├─deliver fail (permanent)─────▶ dead          (terminal)
 *                  │
 *                  └─deliver fail (transient)──┐
 *                        attempts < max        │ attempts ≥ max
 *                        nextAttemptAt =       ▼
 *                        now + backoff       dead                 (terminal)
 *                        (stays pending)
 *
 * Backoff: `baseMs · 2^(attempts-1)` capped at `capMs` (defaults 5 s → 5 min,
 * 8 attempts). Rows are keyed by the DEDUP id `(ruleId, dedupRef, targetId)`
 * — for immediate rules `dedupRef` is the trackId, which IS the durable
 * `maxPerTrack: 1` guarantee (D-3): re-enqueueing the same (rule, track,
 * target) is a silent no-op whatever the row's status. A record keyed on a
 * reusable event ROWID carries its generation instead (D694). The id is built
 * ONLY in `outbox-key.ts`.
 *
 * Boot watermark: `getWatermark`/`setWatermark` persist the last-processed
 * persist-moment timestamp (meta collection). On start the owner scans
 * records newer than the watermark and re-evaluates them — idempotent
 * thanks to the dedup key — closing the crash gap between a record's
 * persist and its outbox insert.
 */

import type { OccupancyChange, OccupancyWitness } from './occupancy-watcher.js'
import type { NcReleasedImage } from './state-summary/state-summary-stamps.js'
import type { NcUpdateFact } from './update-list.js'
import type { NcAlarmSilentDevice } from './alarm/alarm-not-answering.js'
import type { NcLockOpener } from './lock-opener.js'
import type { NcOutboxLockPrincipal } from './lock-principal-vars.js'
import { loggedOccurrenceKey } from './raise/logged-key.js'
import {
  type AlertEpisodeAction,
  type CamProfile,
  type IScopedLogger,
  type NcConfirmExpect,
  type NcHistoryAttachment,
  type NcLinkedCameraMode,
  type NcLiveOmittedReason,
  type NcLiveTransport,
  type NcMediaImage,
  type NcSystemEventKind,
  RECORD_QUERY_MAX,
  type RecordKindHandle,
  type RecordRow,
  type JudgedNotificationContent,
  type NotificationClosedLines,
  type NcOccupancyCondition,
  type NotificationKeepInFront,
} from '@dominevo/types'
import type { DurableLedgerBody } from '../durable/durable-record-body.js'
import type { DurableKindDeps } from '../durable/durable-wiring.js'
import {
  type CollectedRows,
  collectRecordPages,
  RANGE_FLOOR,
  type RecordPageQuery,
} from '../durable/query-pages.js'
import type { BboxRect } from '../pipeline-analytics/pipeline/zones/geometry.js'
import type { NcOutboxGroup } from './grouped/grouped-payload.js'
import { ncDurableRecordKinds } from './nc-durable-record-kinds.js'
import {
  hasRecordTimestamp,
  isSameOutboxRecord,
  legacyOutboxEntryId,
  type NcOutboxSupersedeInput,
  outboxEntryId,
  outboxRecordIdentity,
  translatedLegacyEntryId,
} from './outbox-key.js'
import type { ReviewJudged } from './review-set.js'
import type { NcRuleAiLanguage, NcRuleAiShape } from './rule-ai.js'
import type { NcLinkedMedia } from './linked-camera-media.js'
import type {
  NcListedDevice,
  NcPackagePhase,
  NcRuleFireRef,
  NcSensorDwellFact,
} from './rule-engine.js'
import { type MayReadRow, type OwnedRow, storedOwnedRow } from './readable-history.js'
import type { NcLastRunRead, NcLastRunRow } from './rule-last-runs.js'
import {
  judgeReachability,
  type NcReachabilityLedgers,
  type NcReachabilityQuestion,
  type NcReachabilityVerdict,
  type NcTellingCandidate,
  reachabilityQuestion,
} from './reachability-join.js'
import type {
  NcCoverCandidate,
  NcCoverFire,
  NcCoverVerdict,
  NcCoverWinner,
} from './replace-cover.js'
import type { NcEnqueueResult, NcEnqueueRowResult } from './enqueue-result.js'
import { joinReasons } from './member-retry.js'
import { NcRefusedRowQueue } from './refused-row-queue.js'
import {
  endedEarly,
  NcHeldLateFiles,
  recordedSend,
  settledPayload,
  toldMeta,
  toldPayload,
  withLateFiles,
} from './round-record.js'
import { commonWinners, coverHoldMs, judgeCoverAll } from './replace-cover.js'
import type { NcOutboxTargetSettings } from './target-settings.js'
import {
  ADDON_RAISE_KIND,
  RAISE_CANCELLED,
  RAISE_SOURCE_UNAVAILABLE,
  RAISE_TOO_LATE,
  raiseOf,
  type NcOutboxRaise,
  type NcRaiseSuppressed,
} from './raise/raise-row.js'
import type { NcAudienceConcern } from './audience/concerns.js'

/**
 * @durable class=ledger owner=notification-center database=events
 *   write="one row per (rule, dedupRef, target) the evaluator matched, inserted in the
 *     same persist moment as the triggering record and re-enqueued as a silent no-op
 *     thereafter; every delivery attempt rewrites it (status, attempts, nextAttemptAt,
 *     lastError, confirm verdict)"
 *   retention="delivery does NOT remove a row — success flips it to 'sent' and history is
 *     a read-only view over the same table. Only two things delete: the boot pass
 *     `pruneBefore(now - 7d)` in `NotificationCenter.start`, which drops TERMINAL
 *     (sent/dead/deleted) rows older than 7 days, ≤5,000 per pass and only at boot; and
 *     `supersede`, which drops still-PENDING rows an alarm's combined delivery replaced. A
 *     delivery its recipient deleted is rewritten as a tombstone (`status:'deleted'`, no
 *     payload) that the same boot prune collects at the same age.
 *     A pending row is never aged out — it retries to `dead` (8 attempts) first."
 */
export const NC_OUTBOX_COLLECTION = 'notification-center:outbox'

/**
 * The bound on one recent-rows read (`tryQueryRecentPersisted`: the boot hydration and the
 * cooldown reseed). Newest first, so a read that hits it drops the OLDEST rows — and says so.
 */
export const NC_OUTBOX_RECENT_QUERY_LIMIT = 10_000
/** Most rows of one winner rule read for one covered row (a camera and a minute holds a handful). */
const NC_COVER_QUERY_LIMIT = 200
/** How long a real send stays in the in-memory ledger (the store write is long done by then). */
const NC_COVER_LEDGER_TTL_MS = 5 * 60_000

/**
 * @durable class=ledger owner=notification-center
 *   write="one row, key `watermark`: the boot-reconcile cursor. Advanced to `now` at the
 *     end of every `reconcile()` (each boot) and every 15th drain tick (~30 s) while
 *     evaluation is live — while this node is alive every persisted record has already
 *     been evaluated in-process, so `now` is correct"
 *   retention="none — one fixed key, overwritten in place, never deleted. Losing it costs
 *     a bounded re-scan: the reconcile falls back to the 15-minute window and the replay
 *     is idempotent through the outbox dedup id."
 */
export const NC_META_COLLECTION = 'notification-center:meta'
const NC_WATERMARK_KEY = 'watermark'

export type NcOutboxStatus = 'pending' | 'sent' | 'dead'

/** The status a deleted delivery's tombstone row carries; never an {@link NcOutboxStatus}. */
const NC_OUTBOX_TOMBSTONE_STATUS = 'deleted'

/** What the outbox holds under one id. `deleted`: its recipient deleted the delivery. */
export type NcOutboxRowState =
  | { readonly state: 'held'; readonly entry: NcOutboxEntry }
  | { readonly state: 'deleted' }
  | { readonly state: 'missing' }

/** The evaluated record kind an outbox row descends from (one per trigger).
 *  `audio-event` is an INTERNAL engine kind (classified-audio, immediate
 *  delivery) — the durable row records it faithfully; the cap-facing history
 *  projection downgrades it to `object-event` until the wire enum ships. */
export type NcOutboxRecordKind =
  | 'object-event'
  | 'track-end'
  | 'device-event'
  | 'package-event'
  | 'audio-event'
  /**
   * A CONFIRMED audio sampling window (`audio-rule-matcher.ts`) — sustained
   * sound, not one classified sample. Internal for the same reason
   * `audio-event` is: `NcHistoryRecordKindSchema` does not carry it, so the
   * cap-facing history projection downgrades it while the durable row keeps
   * the true kind.
   */
  | 'audio-window'
  | 'system-event'
  /**
   * A scheduled timelapse for one camera and one CLOSED schedule window.
   *
   * Internal, like `audio-event`: `NcHistoryRecordKindSchema` does not carry
   * it, so the cap-facing history projection downgrades it (see
   * `notification-center/index.ts`). The durable row keeps the true kind — the
   * alternative is a row that lies about what produced it, which is the one
   * thing this table exists to prevent.
   */
  | 'timelapse'
  /**
   * A multi-camera DIGEST for one closed window of one summary rule.
   *
   * Internal for the same reason as `timelapse`, and CROSS-CAMERA unlike every
   * other kind here: one row per target, never one per camera. The row's
   * `deviceId` is the rule's first camera — a filing address, not a subject.
   */
  | 'ai-summary'
  /**
   * A scheduled calendar-events digest for one closed schedule window.
   * Internal like `timelapse` / `ai-summary`; files under the system device.
   */
  | 'calendar-events'
  /**
   * A scheduled report of one device over a window (planning#1138). Internal
   * like `calendar-events`, but filed under the REAL device id: the report is
   * about that device.
   */
  | 'device-report'
  /**
   * A notification an installed addon raised through `notification-send` (planning#1504): no
   * rule and no device behind it, its words frozen in {@link NcOutboxPayload.raise}. Internal
   * like `calendar-events`; files under the system device.
   */
  | typeof ADDON_RAISE_KIND

/**
 * OCCUPANCY: the count-edge slice frozen onto the payload subject at enqueue —
 * the source of the dispatcher's `{{zone}}`/`{{count}}`/`{{capacity}}` template
 * vars. Present ONLY on rows descending from an occupancy edge.
 *
 * `count` is the CONFIRMED observed count at the edge; `capacity` is the RULE's
 * own `occupancy.count` threshold — two different numbers. `capacity` is frozen
 * from the rule (not from the edge's key threshold) because a `<=C` rule keys on
 * threshold `C+1`, so the key threshold is NOT the operator-configured capacity.
 *
 * `zone` is the occupancy zone NAME: the admin `zones` array is deliberately
 * empty on an occupancy subject (zone scoping lives inside the condition), so
 * the zone name has to ride here. Absent for a frame-scoped edge.
 */
export interface NcOutboxOccupancySubject {
  readonly zone?: string
  readonly count: number
  readonly capacity: number
  readonly occupied: boolean
  /** What is counted; absent = every object, or a row queued before this field. */
  readonly className?: string
  /** The count before the edge; absent = not known, or a row queued before this field. */
  readonly previousCount?: number
  /** When the state the edge ends had begun; absent = not known. */
  readonly previousSinceMs?: number
  /** The edge and the changes seen before it, newest first; absent = not known. */
  readonly recentChanges?: readonly OccupancyChange[]
  /** Only on a row to a target with `debugTools`. */
  readonly debug?: NcOutboxOccupancyDebug
}

/** What the count was made of and what the rule asked of it. */
export interface NcOutboxOccupancyDebug extends OccupancyWitness {
  /** Absent = the rule counts the whole frame. */
  readonly zoneId?: string
  readonly op?: NcOccupancyCondition['op']
}

/**
 * SOUND: what was heard, frozen at intake — the source of the dispatcher's
 * `{{sounds}}` / `{{hitPercent}}` / `{{db}}` template vars. Present ONLY on
 * rows descending from an `audio-window` subject (`NcAudioWindowSubject`,
 * `rule-engine.ts`).
 *
 * `hitPercent` is LEVEL mode only (a LABEL-mode confirmation names labels,
 * never a window share) — absent there, per the missing-var rule.
 */
export interface NcOutboxAudioSubject {
  readonly labels: readonly string[]
  /** Level mode only. */
  readonly hitPercent?: number
  readonly peakDbfs?: number
}

/**
 * AI CONFIRM: the gate's policy, frozen from the rule at enqueue.
 *
 * Its PRESENCE is what switches the gate on — `enabled` is not carried,
 * because a row that says "gate: off" and a row with no gate are the same
 * delivery and only one of them needs a field. Every knob is optional: a row
 * enqueued before a knob existed reads it as the gate's own fallback rather
 * than as zero.
 */
export interface NcOutboxConfirmPolicy {
  readonly profileId?: string
  readonly prompt?: string
  readonly expect?: NcConfirmExpect
  readonly timeoutMs?: number
  readonly onTimeout?: 'fire' | 'suppress'
  readonly maxImagePx?: number
}

/**
 * AI NARRATION: the analyst's policy, frozen from the rule at enqueue.
 *
 * The sibling of {@link NcOutboxConfirmPolicy} and it obeys the same two rules:
 * its PRESENCE is what switches the pass on (`enabled` is not carried — a row
 * that says "ai: off" and a row with no ai are the same delivery), and every
 * knob is optional so a row enqueued before a knob existed reads it as the
 * analyst's own fallback rather than as zero.
 *
 * `shape` is the exception and is REQUIRED: it says which of the three
 * questions this row is worth asking, it is derived from the row itself
 * (`rule-ai-policy.ts`), and a row that could not say would have to guess.
 *
 * `maxWords` is absent whenever the operator did not author one — the default
 * belongs to the delivery TARGET, and one row fans out to targets with
 * different budgets, so it can only be resolved at send time.
 */
export interface NcOutboxAiPolicy {
  readonly shape: NcRuleAiShape
  readonly profileId?: string
  readonly prompt?: string
  readonly language?: NcRuleAiLanguage
  readonly maxWords?: number
  readonly maxImagePx?: number
  readonly timeoutMs?: number
  /** OCCUPANCY only: the count the notification CLAIMS — what the model is
   *  asked to agree or disagree with. */
  readonly claimedCount?: number
  /** OCCUPANCY only: the zone the count is about, when the edge had one. */
  readonly zone?: string
}

/** One camera's still on a linked-set sensor row (ADR 0632) — the owner, and
 *  the camera the shelf photographed for it. */
export interface NcLinkedCameraStill {
  /** The linked-camera shelf owner that serves the picture. */
  readonly ownerId: string
  /** The camera the shelf photographed for that owner. */
  readonly cameraId: number
}

/**
 * What the gate DECIDED, written back onto the durable row after the fact.
 *
 * The audit half of the feature: "why did I not get a notification at 04:12"
 * is answerable from SQLite instead of from a log line that has since rotated,
 * and `failOpen` distinguishes "the model looked and disagreed" from "the
 * model never answered" — which the delivery outcome alone cannot.
 */
export interface NcOutboxConfirmVerdict {
  readonly decision: 'confirmed' | 'suppressed' | 'failed-open'
  readonly reason: string
  /** Present when no usable verdict was obtained, naming WHY. */
  readonly failOpen?: 'timeout' | 'error' | 'no-image' | 'busy' | 'unparseable'
  readonly count?: number
  readonly model?: string
  /**
   * A GROUPED row is judged tile by tile (D692 §6.2 item 9): what each tile's judgement came
   * to before the pass settled. Absent on every other row.
   */
  readonly tiles?: NcConfirmTileCounts
  /** On a grouped row, the WHOLE pass (every tile it judged), never one tile's call. */
  readonly latencyMs: number
  readonly at: number
}

/**
 * One grouped confirm pass, counted per tile (D692). The five are disjoint except `untried`,
 * which is ALSO counted in `noAnswer` (row `onTimeout: 'suppress'`) or in `unjudged`
 * (fail-open, the default): a tile the pass budget left no time for is a no-answer like any
 * other, and the row's own no-answer policy decides which.
 */
export interface NcConfirmTileCounts {
  /** The gate said yes — the first one ends the pass. */
  readonly confirmed: number
  /** The model ANSWERED no. */
  readonly rejected: number
  /** No answer, and the row's policy (`onTimeout: 'suppress'`) makes a no-answer suppress. */
  readonly noAnswer: number
  /** No answer that fails open: the gate failed open on the tile, or threw. */
  readonly unjudged: number
  /** Never asked: the pass budget (`confirm.timeoutMs`) was spent before the tile's turn. */
  readonly untried: number
}

/** The notification intent snapshot frozen at enqueue time. */
// The grouped payload's shapes live with their one reader (D692).
export type {
  NcGroupView,
  NcOutboxGroup,
  NcOutboxGroupLegacy,
  NcOutboxGroupMemberV2,
  NcOutboxGroupV2,
} from './grouped/grouped-payload.js'

/** What an intrusion push names (D706): the distinct locations of the devices that matched. */
export interface NcOutboxAlarmIntrusion {
  readonly locations: readonly string[]
}

/**
 * A delivery sitting in a group window (operator, 2026-11-12).
 *
 * The row is already durable. The drain skips it while this is set. The flush
 * either removes the mark and sends the row as itself, or marks it sent and
 * points {@link NcOutboxPayload.groupedInto} at the one summary.
 */
export interface NcGroupHold {
  readonly key: string
  readonly openedAt: number
  readonly releaseAt: number
}

/**
 * The members of a group send to try again (planning#1406): their push certainly never left, so
 * sending again cannot duplicate it. `reached` = some member of an earlier attempt got the
 * notification, which decides whether the row ends sent or dead once the retries run out.
 */
export interface NcMemberRetry {
  readonly members: readonly string[]
  readonly reached: boolean
  /** Every member outside `members` got it (or needed no send): a finished retry then covers. */
  readonly clean: boolean
  /** The members this row has not been sent to yet: they waited for its footage (D1334). */
  readonly waited?: readonly string[]
  /** The members an earlier round failed for good, and why: it ends on the row's `lastError`. */
  readonly unreached?: string
  /** The members an earlier pass left out for their person's own stop (planning#1504). */
  readonly stopped?: readonly NcStoppedMember[]
}

/** A group member left out because its person stopped the cameras of the row (planning#1504), or silenced it. */
export interface NcStoppedMember {
  readonly targetId: string
  readonly userId: string
  /** Left out for this silence of its person, not for a stop (planning#1557). */
  readonly snoozeId?: string
}

/**
 * What a row's still shows. A rule only ever freezes one of its own modes; `scene-boxes` (every
 * tracked object outlined) is the debug tools' drawing and stays an internal mode of the row.
 */
export type NcRowImage = NcMediaImage | 'scene-boxes'

export interface NcOutboxPayload {
  /**
   * The area of the expanded app notification (planning#1502). The type is the one only
   * `judgeNotificationContent` returns, so whatever writes this field has to go through the judge.
   * Two write it: the raise door, and the alarm for its own messages (`alarm/alarm-content.ts`). The
   * mark is the compiler's only; a row read back is text, so the dispatcher checks the byte size
   * again when it freezes the content (`content-freeze.ts`) and does not judge the tree twice.
   */
  readonly content?: JudgedNotificationContent
  /**
   * What a phone that draws `content` shows while the notification is closed. Used only when the
   * body it is sent with is the hub's own list of the same things (`body-over-content.ts`).
   */
  readonly closed?: NotificationClosedLines
  /**
   * The message's own text, as the catalog words it, says nothing `content` does not draw. Set by a
   * producer whose text is more than the one placeholder of the list.
   */
  readonly bodyRepeatsContent?: true
  /** `content` is drawn under a text that lists the same things too: one of them says more. */
  readonly drawnBesideBody?: true
  /** Written by a failed attempt that left members to retry; read by the next delivery. */
  readonly memberRetry?: NcMemberRetry
  readonly ruleName: string
  readonly delivery:
    | 'immediate'
    | 'track-end'
    | 'device-event'
    | 'package-event'
    | 'system-event'
    /** Fired on a SCHEDULE BOUNDARY, not on a persisted record. `NcDelivery`
     *  is frozen, so this is internal-only and projected down for the cap. */
    | 'timelapse'
    /** Fired when a digest WINDOW closes and its tracks have settled. Internal
     *  and projected down for the cap, exactly like `timelapse`. */
    | 'ai-summary'
    /** Fired on a schedule boundary with upcoming calendar events. Internal. */
    | 'calendar-events'
    /** Fired on a schedule boundary with one device's report. Internal. */
    | 'device-report'
    /** Raised by an addon through `notification-send`. Internal. */
    | typeof ADDON_RAISE_KIND
  /** What an addon raised (planning#1504): the row's own words, sent verbatim. Only on its rows. */
  readonly raise?: NcOutboxRaise
  /**
   * A raised row that ended `sent` with nothing leaving (a snooze, a muted target): the person's
   * inbox skips it. Written only on a raised row.
   */
  readonly suppressed?: NcRaiseSuppressed
  /**
   * The people the addon behind the row allowed its subject to, at the last send that asked
   * (planning#1589). Absent on a row about nothing an addon limits, and on one no send judged yet:
   * `mayReadRow` tells the two apart.
   */
  readonly audience?: readonly string[]
  /**
   * The row came from an operator-injected SYNTHETIC event (the rule tester),
   * not from a persisted pipeline/sensor record.
   *
   * Frozen here and nowhere else, and only when true — an absent field is the
   * ordinary case, so every row written before the tester existed still reads
   * exactly as it did. Nothing in the delivery path branches on it: the
   * dispatcher, the degrade engine and the notifier see an ordinary row, which
   * is the whole point of testing through them. It exists so that a support
   * question three weeks later ("did I really get a notification at 04:12?")
   * has an answer in the durable record rather than in someone's memory.
   */
  readonly synthetic?: true
  readonly priority: number
  /** What its rule said about keeping it in front (planning#1636), frozen. Absent = nothing. */
  readonly keepInFront?: NotificationKeepInFront
  readonly template?: { readonly title?: string; readonly body?: string }
  /**
   * `'none'` = this row ships no still. Any other value means it does; WHAT the
   * still shows is {@link mediaImage} (D897). Rows written before D897 carry
   * the legacy attach policy here and no `mediaImage` — `payloadImageMode`
   * reads both.
   */
  readonly media: 'best' | 'best-matching' | 'keyFrame' | 'none'
  /**
   * D897: how the still is rendered from the clean source frame — frozen from
   * the rule's `media.image` at enqueue. `scene-boxes` comes from the debug
   * still's row and from rows queued before D1249, never from a rule. Absent on
   * a row written before D897.
   */
  readonly mediaImage?: NcRowImage
  /**
   * Draw the zones in {@link matchedZoneIds} on the picture (a scene mode
   * only). Set on the debug still's row; a rule froze it until D1249.
   */
  readonly mediaShowTriggerZone?: true
  /**
   * Draw the subject's path on the picture (every mode a subject is drawn on, a
   * crop included). Set on the debug still's row; a rule froze it until D1249.
   */
  readonly mediaShowSubjectPath?: true
  /** LEGACY — read, never written (D897). Zone ids a pre-D897 `zoneCrop` row
   *  cropped to; `payloadImageMode` reads it as `clean` + the zone drawn. */
  readonly mediaZoneIds?: readonly string[]
  /**
   * THE ZONES THAT FIRED THIS ROW — frozen at enqueue from the rule's zone
   * condition.
   *
   * The still ladder narrows to the frames whose subject was inside one of
   * them (`trigger-zone-still.ts`): a rule named "Persona su Uscio" whose
   * picture shows the person on the road is a notification that lies about its
   * own reason, and it happened on 17% of that rule's live fires. Distinct from
   * {@link mediaZoneIds}, which says "cut the picture down to this zone" —
   * this one says "the picture must be ABOUT this zone".
   *
   * Absent on every row a zone-less rule produced, and on every row written
   * before this field, so both read exactly as before.
   */
  readonly triggerZoneIds?: readonly string[]
  /**
   * The zones the {@link mediaShowTriggerZone} overlay draws: every zone of the
   * camera on the debug still, the zones the event triggered on a row queued
   * before D1249. An overlay row without it draws no zone.
   */
  readonly matchedZoneIds?: readonly string[]
  /** LEGACY — read, never written (D897): a pre-D897 row's frame choice,
   *  mapped by `payloadImageMode`. */
  readonly mediaFrame?: 'cropped' | 'full' | 'boxed'
  /** Attach a GIF cut from the broker's clip ring around the subject timestamp. */
  readonly mediaGif?: boolean
  /** Rule asked for an MP4 clip too (best-effort, like the gif). */
  readonly mediaClip?: boolean
  /** Rule asked for the event's audio too (planning#1172), cut from the clip window. */
  readonly mediaAudio?: boolean
  /** Rule asked for a live view (planning#971): the grant is minted at SEND, never frozen here. */
  readonly mediaLive?: boolean
  /** The mode the rule STORED for a device's linked cameras; absent = the cluster default (D1321). */
  readonly mediaLinkedCameras?: NcLinkedCameraMode
  /** How the live view is carried (planning#1359). Absent = webrtc. */
  readonly mediaLiveTransport?: NcLiveTransport
  /** The stream an HLS live view is cut from. Absent = the default live profile. */
  readonly mediaLiveProfile?: CamProfile
  /** The rule's linked devices (`media.devices`): only an explicit `false` is frozen; absent = on. */
  readonly mediaDevices?: boolean
  /** Why the last send went without the live view the rule asked for. */
  readonly liveOmitted?: NcLiveOmittedReason
  /** Stream profile to cut footage from. Absent = the cheapest assigned. */
  readonly mediaProfile?: string
  readonly mediaClipPreRollSec?: number
  /** Playback rate for the attached gif / clip. Absent = the broker's 2x. */
  readonly mediaClipSpeed?: number
  readonly mediaClipPostRollSec?: number
  /**
   * The matched-condition ids frozen at enqueue (from the rule evaluation) —
   * the `best-matching` media policy reads this to attach the media that
   * explains WHY the rule fired (`identities` → face crop, `plates` → plate
   * crop). Absent when the rule carried no conditions. Never changes after
   * enqueue, like {@link ruleName}.
   */
  readonly matchedOn?: readonly string[]
  /**
   * The GROUPED window this row speaks for (D692): the v2 shape a grouped close writes,
   * or a D143 burst revision still pending at deploy (read, never written). Absent on every
   * row of a non-grouped rule. Every read goes through `readOutboxGroup`
   * (`grouped/grouped-payload.ts`); the push carries no `tag`.
   */
  readonly group?: NcOutboxGroup
  /**
   * This row is waiting out a group window. Absent on every row that should
   * drain on its own. The drain skips a row that still carries it.
   */
  readonly groupHold?: NcGroupHold
  /**
   * The summary row this delivery was folded into. Set when the row is marked
   * sent without itself being handed to a notifier. History reads it so each
   * item still points at the one notification the operator received.
   */
  readonly groupedInto?: string
  /**
   * Every summary a fold produced, when more than one. The member reads `sent` only when
   * all of them were delivered, and `dead` when all are terminal and one died.
   */
  readonly foldedSummaries?: readonly string[]
  /**
   * D706: this alarm rule's push went out while the alarm was in its entry delay or had
   * triggered. Its TITLE is the intrusion line naming these locations (`alarm.intrusion.title`)
   * in place of the rule's name or authored title; the body is unchanged. Frozen at enqueue —
   * a location renamed later does not rewrite what the alarm said. Absent on every other row.
   */
  readonly alarmIntrusion?: NcOutboxAlarmIntrusion
  /**
   * The match behind this row reached the armed panel, whatever its push then became (plain,
   * intrusion): the row is never held back for the name of who opened a lock (planning#1683).
   */
  readonly alarmMatch?: true
  /**
   * Media this row was created with, named by id in the hub `artifacts` store, attached verbatim
   * by the dispatcher, IN ORDER — the image first, so a notifier that shows only one attachment
   * shows the picture.
   *
   * Distinct from every other media field here: those name a POLICY the dispatcher resolves
   * against the media store at send time (D-3 "best media available at the moment"), because an
   * event's crops keep landing after the row is written. A timelapse has no such story — the
   * video is finished before the row exists and will never improve — so the row names the
   * artefact itself.
   *
   * An id and never bytes: this payload is durable JSON rewritten on every delivery attempt, and
   * an mp4 on it would be a multi-megabyte row.
   */
  readonly artifacts?: ReadonlyArray<{
    readonly mediaType: 'image' | 'gif' | 'video' | 'audio'
    readonly artifactId: string
    readonly mime: string
    readonly name: string
    /** Stands in for `content` where nothing is drawn: see `AttachmentSchema.undrawn`. */
    readonly undrawn?: true
  }>
  /**
   * Ids of the artefacts (still, then gif, then clip) THIS row's successful
   * delivery indexed in the artefact library (`NcArtifactIndex`) — a
   * REFERENCE, never the bytes. Written back onto the row by
   * {@link NcOutbox.attempt} from the `NcDeliverResult` the dispatcher
   * returned for the attempt that actually shipped, exactly like
   * {@link confirmVerdict}: one write path, so history can never name an
   * artefact a delivery did not produce.
   *
   * Absent on: a row still pending/dead, a row delivered before this field
   * shipped, a wiring with no artefact index configured, or a delivery whose
   * media resolve found nothing to attach. `getHistory` projects it straight
   * through as `NcHistoryEntry.artifactIds`; resolving an id to a fetchable
   * URL is a SEPARATE call (`notificationRules.resolveArtifactUrl`): a caller that wants a link
   * mints one on demand rather than trusting one frozen at delivery time.
   */
  readonly artifactIds?: readonly string[]
  /**
   * Every file this delivery attached, by kind, including one the hub could not store (planning#1289).
   * Written with {@link artifactIds} and projected as `NcHistoryEntry.attachments`. Optional on purpose:
   * a row written before this field shipped has none.
   */
  readonly attachments?: readonly NcHistoryAttachment[]
  /**
   * The members of a group that were told while the others still wait for the footage (D1334): the row
   * is theirs already, so it ends `sent` and stands in their history whatever becomes of the others.
   * Gone once the others were sent to: the row then speaks for the whole group.
   */
  readonly toldMembers?: readonly string[]
  /** The id a phone and the history were told of, of a file that could not be made. */
  readonly withdrawnArtifactId?: string
  /** The id a round that did not wait named before its file existed. */
  readonly promisedArtifactId?: string
  /**
   * The title and body the successful send actually rendered. Frozen so
   * history does not re-render them later. Absent until that send, and on a
   * suppression that returned before a notification was built.
   */
  readonly renderedTitle?: string
  readonly renderedBody?: string
  /** AI CONFIRM policy — see {@link NcOutboxConfirmPolicy}. Absent = no gate. */
  readonly confirm?: NcOutboxConfirmPolicy
  /** AI NARRATION policy — see {@link NcOutboxAiPolicy}. Absent = no pass, and
   *  the body is byte-for-byte what it was before the feature existed. */
  readonly ai?: NcOutboxAiPolicy
  /** The gate's verdict, written back after it ran. Absent = it has not. */
  readonly confirmVerdict?: NcOutboxConfirmVerdict
  /**
   * The rules that may cover this row (planning#1481), frozen at enqueue with their times: the
   * row is held for the longest wait and judged at drain (`coverVerdict`). Absent = never held.
   */
  readonly replacers?: readonly NcCoverWinner[]
  /** Set by the one real send (the dispatcher's `delivered`). A winner covers only with it. */
  readonly deliveredAt?: number
  /**
   * A group summary stands for several fires: the time and camera of each one (planning#1481).
   * The summary's own `deviceId` is the system's, so the winners are looked up by THESE. It is
   * replaced only when every one of them is covered. Absent = one fire, `createdAt` on `deviceId`.
   */
  readonly coverFires?: readonly NcCoverFire[]
  /**
   * The cameras a message about several of them speaks for (planning#1504); its own `deviceId` is
   * only where it is filed. Absent = one camera, `deviceId`.
   */
  readonly coveredDeviceIds?: readonly number[]
  /**
   * A sensor linked to several cameras (`linkedSensorId`): the row is filed under the first camera,
   * and it is this sensor, or all the cameras that took its row, a person stops (planning#1504).
   */
  readonly linkedSet?: { readonly sensorId: number; readonly rowCameraIds: readonly number[] }
  /** This row was not sent: its recipient stopped every camera it speaks for (planning#1504). */
  readonly stoppedByRecipient?: true
  /** The group went out without these members: their people stopped those cameras (planning#1504). */
  readonly stoppedMembers?: readonly NcStoppedMember[]
  /** This row was not sent: the winner named here reached the same recipient (planning#1481). */
  readonly replacedBy?: {
    readonly ruleId: string
    readonly ruleName: string
    readonly winnerRowId: string
    readonly at: number
    /** The winner's {@link NcOutboxPayload.gateOwner}. */
    readonly gateOwner?: string
  }
  /**
   * The owner of a personal rule with a service condition, frozen at the fire (planning#1662): the
   * history tells nobody else of this row (`readable-history.ts`). Absent = the rule had none.
   */
  readonly gateOwner?: string
  /**
   * The cooldown window this fire CONSUMED, frozen only when a confirm gate
   * could later cancel the delivery.
   *
   * A suppressed notification must not leave the camera silent for the
   * cooldown it never used — the next subject would be swallowed by a window
   * opened for a subject the model rejected. The instant is carried alongside
   * the key so the rollback can refuse to touch a window a LATER fire has
   * since opened.
   */
  readonly cooldown?: { readonly key: string; readonly at: number }
  /**
   * D692 §3.6: a GROUPED row stamps one cooldown key per member class at its close; this
   * is the list of those stamps, frozen (like {@link cooldown}) only when a confirm gate
   * could later cancel the delivery. The rollback restores each key only if no LATER fire
   * has replaced it (Task 13).
   */
  readonly cooldowns?: readonly NcCooldownStamp[]
  /**
   * The target's own settings the dispatcher applies at send — the picture
   * kind it receives and whether it gets buttons (D1032). Frozen by
   * `target-settings.ts` for every kind of row; absent = the row as produced.
   */
  readonly targetSettings?: NcOutboxTargetSettings
  /** Per-target passthrough params from the rule target. */
  readonly params?: Readonly<Record<string, unknown>>
  readonly subject: {
    readonly deviceId: number
    readonly trackId?: string
    /**
     * SENSOR rows of a linked set in `each` mode (ADR 0632): the other cameras'
     * stills, in camera order, after {@link trackId}'s — each with the camera
     * the shelf PHOTOGRAPHED, carried rather than inferred from its index (a
     * mute between capture and evaluation shifts {@link linkedCameraIds}).
     * They ship after the primary's still AND footage, in whatever room the
     * target has left. Absent everywhere else.
     */
    readonly extraStills?: readonly NcLinkedCameraStill[]
    /**
     * SENSOR rows of a linked set (ADR 0632): the raw per-camera stills the
     * AI narration reads, in camera order, each with its camera — never the
     * composed mosaic (D154's reason: a composite is a worse input than its
     * parts). Absent everywhere else.
     */
    readonly analysisTiles?: readonly NcLinkedCameraStill[]
    /**
     * A linked set's photographs, one per camera, beside their mosaic: what each recipient is
     * shown is chosen from it at send (D1321). Also on an alarm row whose trigger was a linked
     * set. Absent everywhere else, and on a row written before this field, which ships as frozen.
     */
    readonly linkedMedia?: NcLinkedMedia
    /** SENSOR rows of a linked set: every camera the row shows, primary first. */
    readonly linkedCameraIds?: readonly number[]
    readonly eventId?: string
    readonly className: string
    readonly label?: string
    /**
     * The subject's box, NORMALISED `[0,1]` against the full detection frame
     * (no letterbox), frozen at enqueue. Absent when the event had no box or no
     * frame size to normalise it with, and on every row written before this
     * field.
     */
    readonly bbox?: BboxRect
    /**
     * WHAT {@link label} is, when the pipeline said so — a recognised person or
     * a read plate. It picks the SENTENCE: "Alice è arrivato" and "Veicolo
     * AB123CD" are different catalog keys, and one `{{label}}` slot cannot word
     * both. Absent on a sub-class, an unattributed legacy label, and every row
     * written before this field.
     */
    readonly labelKind?: 'identity' | 'plate'
    readonly confidence?: number
    readonly zones: readonly string[]
    readonly timestamp: number
    /**
     * WHEN THE CHANGE HAPPENED, frozen at enqueue, when the source could date
     * it earlier than {@link timestamp} (occupancy edges — see
     * `NcRuleSubject.observedAt`). The footage cut is anchored on it
     * (`media-anchor.ts`), so it has to survive the outbox: a row may drain a
     * retry later and must still ask for the window it was written for.
     *
     * Absent on every row written before this field and on every source that
     * cannot date its own change — which the anchor reads as UNKNOWN and
     * answers with `timestamp`, out loud.
     */
    readonly observedAt?: number
    /** OCCUPANCY rows only — see {@link NcOutboxOccupancySubject}. */
    readonly occupancy?: NcOutboxOccupancySubject
    /**
     * PACKAGE rows only: which half of the parcel's life this row is.
     *
     * It picks the SENTENCE. Without it both phases rendered through
     * `detection.title` / `detection.body`, so a pick-up arrived titled with
     * the delivery rule's own name and worded identically to the delivery —
     * the operator read his two notifications as the same one sent twice
     * (2026-09-08). Absent on every row enqueued before this field, which is
     * why the dispatcher still falls back to the detection keys: a durable row
     * must drain with the words it was written for.
     */
    readonly packagePhase?: NcPackagePhase
    /**
     * PACKAGE rows only: the delivery was not confirmed by the vision model.
     * Picks the "possible" sentence. Absent on every row written before this
     * field, which keeps the ordinary delivery words.
     */
    readonly packagePossible?: boolean
    /** A DELIVERED parcel only (planning#1650): the instant of the look its box is from. The row is
     *  dated later when a model check ran in between. Absent on a row written before this field,
     *  which reads as `timestamp`. */
    readonly packageSeenAt?: number
    /** A DELIVERED parcel to a target with `debugTools` only (planning#1650): what it was
     *  judged with, kept on its review box and beside the answer. */
    readonly packageDebug?: ReviewJudged
    /** SOUND rows only: what was heard, frozen at intake for `{{sounds}}`,
     *  `{{hitPercent}}` and `{{db}}`. */
    readonly audio?: NcOutboxAudioSubject
    /** DEVICE-EVENT rows only: the device's raw event token (`press`, `open`),
     *  for `{{eventType}}`. Absent when the device sends none. */
    readonly eventType?: string
    /** DEVICE-EVENT rows only: the state token the device moved to (`unlocked`,
     *  `open`, `pressed`), frozen at enqueue for `{{sensorState}}`. Absent when
     *  the slice and the event token name no state. */
    readonly sensorState?: string
    /** A LOCK edge only (planning#1234): who the lock named and by what method, frozen at
     *  enqueue for `{{lockUserName}}` and `{{lockMethod}}`. Absent when it named nobody. */
    readonly lockPrincipal?: NcOutboxLockPrincipal
    /** A lock's OPENING only (planning#1683): who or what opened it, for `{{openedBy}}` and the
     *  default title. */
    readonly lockOpener?: NcLockOpener
    /** A sensor DWELL row only (planning#1145): which notice of the episode this is,
     *  frozen at enqueue for `{{heldFor}}`, `{{since}}`, `{{repeat}}` and the default
     *  wording. Absent on every other row. */
    readonly sensorDwell?: NcSensorDwellFact
    /** A FINISHED appliance cycle only: the appliance (the sensor, never the
     *  camera linked to it) whose duration and energy the default sentence
     *  reads. Absent on every other row. */
    readonly applianceCycle?: {
      readonly deviceId: number
      /** The rule's own floor (`conditions.applianceCycle`), frozen at enqueue; absent = none. */
      readonly minDurationSec?: number
      readonly minEnergyKwh?: number
    }
    /** SENSOR rows only (a device event whose source is a sensor): the sensor
     *  and its display name, frozen at enqueue — `{{sensor}}` and the default
     *  title. Absent on a row written before this field, which keeps the
     *  rule's name as its title. */
    readonly sensor?: { readonly deviceId: number; readonly name: string }
    /** Infrastructure/liveness/update event normalized at intake. */
    readonly systemEvent?: {
      readonly kind: NcSystemEventKind
      readonly subject: string
      /** Catalog keys + their params, frozen at intake — see
       *  `NcSystemEventSubject` (rule-engine.ts) for why the key and not the
       *  sentence. */
      readonly titleKey?: string
      readonly bodyKey?: string
      readonly textParams?: Readonly<Record<string, string>>
      /** LEGACY frozen sentences on rows enqueued before the catalog. Read,
       *  never written — a durable row must not drain blank. */
      readonly title?: string
      readonly body?: string
      /** The count the sentence pluralises on, frozen at intake. Absent on
       *  every sentence that does not count anything. */
      readonly textCount?: number
      /** What a message about updates lists, per node; worded at delivery. */
      readonly updates?: readonly NcUpdateFact[]
      /** The released images the message names (`state-summary/said-images.ts`). */
      readonly releasedImages?: readonly NcReleasedImage[]
      /** A state summary only about devices: which ones (planning#1504). */
      readonly coveredDeviceIds?: readonly number[]
      /** Every device a list or a summary names (D1352) — see `NcSystemEventSubject`. */
      readonly listedDevices?: readonly NcListedDevice[]
      /** Delivered without a sound; read back by a burst built from this row. */
      readonly silent?: true
      /** It names a failure: worded by the catalogue, never by the rule's template. */
      readonly failure?: true
      /** A burst with a danger in it: never made quiet for another notification. */
      readonly safety?: true
      /** `alarm-triggered` rows the pipeline set off — see
       *  {@link NcRuleFireRef}. Its presence is what makes this row the
       *  COMBINED delivery: alarm words, the triggering rule's pictures. */
      readonly alarmSource?: NcRuleFireRef
      /** The incident's other subjects (D705) — see `NcSystemEventSubject`. */
      readonly alarmFollowers?: readonly NcRuleFireRef[]
      /** The covered devices that do not answer (D1311) — see `NcSystemEventSubject`. */
      readonly notAnswering?: readonly NcAlarmSilentDevice[]
      /**
       * An alert's own action (`Alert.action`), frozen on a RAISED alert episode so
       * the notification can offer it (`alert-action-buttons.ts`). Absent on every
       * other kind, on a resolved edge and on an alert with no action.
       */
      readonly alertAction?: AlertEpisodeAction
      /**
       * `device-attention-*` rows only: the codes of the faults the episode
       * named, frozen at intake. Each "Confirm" button is bound to one of them
       * (`device-fault-buttons.ts`).
       */
      readonly faultCodes?: readonly string[]
      /** The facts `reachability-join.ts` reads — see `NcSystemEventSubject`. */
      readonly reachability?: 'only' | 'some'
      readonly onlineSince?: number
      /**
       * `addon-event` rows only: the qualified kind id `<addonId>/<kind>`, frozen at
       * intake. The snooze buttons look the kind's `snoozeKey` up with it (planning#907).
       */
      readonly addonEventKind?: string
      /**
       * `addon-event` rows only: the ids the event said it is about (planning#1589), judged by its
       * addon at the send. Absent = it stated none; empty = it stated what cannot be read.
       */
      readonly subjectIds?: readonly string[]
      /** A grouped summary of addon events: what each of them was about. */
      readonly concerns?: readonly NcAudienceConcern[]
      readonly deviceId?: number
      /**
       * The device's `DeviceType` at intake. Frozen here — not looked up at
       * delivery — because the row may drain days later, by which time the
       * device can have been deleted; and because a cap mount may not compose
       * addon output with backend state (CLAUDE.md). The tap URL reads it to
       * decide whether the device page's Stream Broker tab is a tab this
       * device even has (`system-event-tap-url.ts`).
       *
       * Absent on a row enqueued before the intake stamped it, and on a device
       * the mirror could not name. Absence means "not known to be a camera",
       * never "not a camera".
       */
      readonly deviceType?: string
      readonly nodeId?: string
      readonly packageName?: string
      /**
       * Every node / package the row names, when the intake batched more than
       * one — the same two fields `NcSystemEventSubject` carries.
       *
       * Declared here to be READ BACK, exactly as `deviceType` was (D305): the
       * enqueue spreads the whole `systemEvent` onto the payload, so live rows
       * have carried both since the batching intake landed and nothing
       * migrates. `packageNames` is what the "apply these updates" button
       * applies; `nodeId` (singular, above) is what makes it mintable at all.
       */
      readonly nodeIds?: readonly string[]
      readonly packageNames?: readonly string[]
      readonly data: Readonly<Record<string, unknown>>
    }
  }
}

export interface NcOutboxEntry {
  readonly id: string
  readonly ruleId: string
  readonly targetId: string
  readonly deviceId: number
  readonly recordKind: NcOutboxRecordKind
  readonly recordId: string
  readonly trackId?: string
  readonly status: NcOutboxStatus
  readonly attempts: number
  readonly nextAttemptAt: number
  readonly createdAt: number
  readonly updatedAt: number
  readonly lastError?: string
  readonly payload: NcOutboxPayload
}

/** Enqueue input — everything but the lifecycle bookkeeping. */
export interface NcOutboxEnqueueInput {
  readonly ruleId: string
  readonly targetId: string
  readonly deviceId: number
  readonly recordKind: NcOutboxRecordKind
  readonly recordId: string
  readonly trackId?: string
  /**
   * Override the dedup key's middle segment. Absent = `trackId ?? recordId`,
   * which is the `maxPerTrack: 1` guarantee and stays the default for every
   * ordinary fire.
   *
   * It exists for a notification that speaks for MORE than one track: a grouped window
   * (D692) is keyed by its `windowKey`, so a replay of the same window after a respawn
   * lands on the same id and is swallowed by the guarantee that makes the first send
   * exactly-once. Bounded: ONE row per (rule, window, target).
   */
  readonly dedupRef?: string
  /**
   * Hold the row this long before its first attempt (a covered row waits for its winner,
   * planning#1481). Durable: it is the row's own `nextAttemptAt`, so a restart keeps the wait.
   */
  readonly holdMs?: number
  readonly payload: NcOutboxPayload
}

/** One cooldown window a fire consumed: its key and the instant it was stamped. */
export interface NcCooldownStamp {
  readonly key: string
  readonly at: number
}

/** The values a filter names, as a list; absent = no narrowing. */
function valuesOf<T extends string | number>(
  value: T | readonly T[] | undefined,
): readonly T[] | undefined {
  if (value === undefined) return undefined
  return typeof value === 'object' ? value : [value]
}

/** The most single-valued store queries one history call expands into (`ruleId` x `deviceId` x `status`). */
export const HISTORY_QUERY_MAX_COMBINATIONS = 100

/**
 * The equality sets of a history query: the cartesian product of its multi-valued indexed filters. The
 * store pages a `where` in index order, so a set cannot be one IN: it is asked once per combination and the
 * answers are merged.
 */
export function historyCombinations(
  query: NcHistoryQuery,
): readonly Record<string, string | number>[] {
  const axes: readonly (readonly [string, readonly (string | number)[] | undefined])[] = [
    ['ruleId', valuesOf(query.ruleId)],
    ['deviceId', valuesOf(query.deviceId)],
    ['status', valuesOf(query.status)],
  ]
  let combos: Record<string, string | number>[] = [{}]
  for (const [field, values] of axes) {
    if (values === undefined) continue
    combos = combos.flatMap((c) => values.map((v) => ({ ...c, [field]: v })))
  }
  return combos
}

/**
 * What {@link NcOutbox.queryTrackHistory} read: the matching rows, whether the scan stopped at its
 * ceiling (older rows were NOT read), and the fire time of the oldest row it did read.
 */
export interface TrackHistoryRead {
  readonly entries: readonly NcOutboxEntry[]
  readonly truncated: boolean
  readonly oldestScanned: number | null
}

/** Filter for {@link NcOutbox.queryHistory} (already validated by the cap). */
export interface NcHistoryQuery {
  /** One value, or several (any of them): each is pushed to the store as an equality or an IN. */
  readonly ruleId?: string | readonly string[]
  readonly deviceId?: number | readonly number[]
  readonly status?: NcOutboxStatus | readonly NcOutboxStatus[]
  /** Inclusive lower bound on the fire time (`createdAt`, epoch ms). */
  readonly since?: number
  /** Inclusive upper bound on the fire time (`createdAt`, epoch ms). */
  readonly until?: number
  readonly limit: number
}

/** Files finished after the message that did not wait for them had left (D1334). */
export interface NcLateFiles {
  readonly artifactIds: readonly string[]
  readonly attachments: readonly NcHistoryAttachment[]
  /** The id that was told and got no file: it leaves the row. */
  readonly notMade?: string
}

/** What a send left behind it: its words and its files. */
export interface NcSentRecord {
  readonly liveOmitted?: NcLiveOmittedReason
  readonly confirm?: NcOutboxConfirmVerdict
  readonly artifactIds?: readonly string[]
  readonly attachments?: readonly NcHistoryAttachment[]
  /** {@link NcOutboxPayload.promisedArtifactId}. */
  readonly promisedArtifactId?: string
  /** Frozen on the row so history reads the sentence that was sent, not one re-rendered later. */
  readonly renderedTitle?: string
  readonly renderedBody?: string
}

/** One round of a group send that is not the last: who was told, and with what (D1334). */
export interface NcToldRound {
  readonly members: readonly string[]
  readonly record: NcSentRecord
}

export type NcDeliverResult =
  /**
   * `confirm` is the AI gate's verdict, carried back so the OUTBOX writes it
   * onto the durable row. The dispatcher has no store and the row is written
   * exactly once per attempt — returning the verdict is how the audit trail
   * gets there without a second write path that could disagree with delivery
   * state (the same reason history is a view over this table and not a
   * separate log).
   *
   * `artifactIds` is the same pattern for the media this attempt indexed —
   * see {@link NcOutboxPayload.artifactIds}.
   */
  | ({
      readonly ok: true
      /** The notifier took a real send. Absent on every benign skip (snooze, opt-out, suppress). */
      readonly delivered?: true
      /**
       * The row ends sent with members of a group that were not reached, and why (member and
       * reason). Written to `lastError`; such a row never covers another rule's row.
       */
      readonly unreached?: string
      /** A raised row a gate silenced: nothing left, and the inbox must not show it. */
      readonly suppressed?: NcRaiseSuppressed
      /** Nothing left: the recipient stopped the camera. {@link NcOutboxPayload.stoppedByRecipient}. */
      readonly stoppedByRecipient?: true
      /** {@link NcOutboxPayload.stoppedMembers}. */
      readonly stoppedMembers?: readonly NcStoppedMember[]
      /** Who the addon behind the row allowed: written to {@link NcOutboxPayload.audience}. */
      readonly audience?: readonly string[]
      /** Files still being made: they join the sent row when they are ready. Never rejects. */
      readonly late?: Promise<NcLateFiles>
    } & NcSentRecord)
  | {
      readonly ok: false
      readonly error: string
      readonly permanent: boolean
      /**
       * A group send whose members listed here certainly never left: the row is retried, naming
       * only them, even on a sent-once target. Absent = nothing may be sent again.
       */
      readonly retry?: NcMemberRetry
      /**
       * Not a failure: the members that do not wait for the footage were sent to, and `retry` names
       * the others. Written to the row before they are sent to, so nobody is sent to twice; it
       * costs no attempt and no delay.
       */
      readonly continues?: true
      /** Whom this round told; written to the row with {@link retry}. */
      readonly told?: NcToldRound
      readonly late?: Promise<NcLateFiles>
      readonly audience?: readonly string[]
      /**
       * Nothing left, because of who may see the subject (planning#1589). `barred` is final and
       * the row is erased; `unanswered` is asked again, on a sent-once target too, and the row is
       * erased when the attempts run out.
       */
      readonly audienceRefused?: 'barred' | 'unanswered'
    }

export interface NcOutboxDeps extends DurableKindDeps {
  readonly logger: IScopedLogger
  /** Delivery executor (the dispatcher). Injected so the outbox stays
   *  transport-agnostic and unit-testable with a fake. */
  readonly deliver: (entry: NcOutboxEntry) => Promise<NcDeliverResult>
  readonly now?: () => number
  readonly backoffBaseMs?: number
  readonly backoffCapMs?: number
  readonly maxAttempts?: number
  /** Max deliveries started per tick, and in flight at once (memory bound). */
  readonly drainBatchSize?: number
  /**
   * How many deliveries of a target may be in flight at once; `null` (the default for a target
   * that sets none) is unlimited. Rows over the limit wait for the next tick: not a failure.
   */
  readonly targetConcurrencyLimit?: (targetId: string) => number | null
  /**
   * `true` for a target whose notification is attempted ONCE: a failed or timed-out attempt is
   * recorded as dead and never retried (a group: our own retry overlapping a slow first pass
   * duplicated members). Absent or `false` = the normal retry with backoff.
   */
  readonly targetSentOnce?: (targetId: string) => boolean
  /**
   * `true` when the row was born of a rule that no longer exists (planning#1169). Judged at the
   * start of every attempt: such a row is cancelled (`dead`, {@link RULE_DELETED_REASON}) and
   * never delivered or retried. A rule list that is not loaded must answer `false` (D49).
   */
  readonly ruleGone?: (entry: NcOutboxEntry) => boolean | Promise<boolean>
  /** What `reachability-join.ts` asks (planning#1773). Absent = nothing is left out. */
  readonly reachability?: NcReachabilityLedgers
  /** Rows whose text is not complete yet (`lock-opener-wait.ts`): skipped by the drain meanwhile. */
  readonly textHold?: NcOutboxTextHold
  /**
   * `true` when the addon that raised this row was DEFINITELY removed from the hub
   * (planning#1504). Asked at every attempt of a raised row only: such a row ends `dead`,
   * {@link RAISE_SOURCE_UNAVAILABLE}. A restart, an update, a crash, an addon that is only
   * switched off, or a state that cannot be read must answer `false`: the row is then sent (D49).
   */
  readonly raiseSourceGone?: (entry: NcOutboxEntry) => boolean | Promise<boolean>
  /**
   * Awaited at the start of every drain, before the concurrency limits are read: the owner loads
   * whatever `targetConcurrencyLimit` answers from (a cold catalog answers "unlimited"). A throw
   * is logged and the drain goes on with what is known.
   */
  readonly prepareDrain?: () => Promise<void>
  /** Delivery deadline, a warning only; default {@link DELIVERY_DEADLINE_MS}. */
  readonly deliveryDeadlineMs?: number
  /** The gaps between the tries of a refused row; default {@link REFUSED_ROW_GAPS_MS}. */
  readonly refusedRowGapsMs?: readonly number[]
  /** Hard ceiling after which a still-unsettled delivery is abandoned; default {@link DELIVERY_ABANDON_MS}. */
  readonly deliveryAbandonMs?: number
  /**
   * Called once a row is stored `sent` (the person's inbox is written from it, planning#1426).
   * Awaited, never allowed to fail the delivery: the owner swallows and logs its own errors, and
   * the boot reconcile writes what a crash between the two lost.
   */
  readonly onSent?: (entry: NcOutboxEntry) => Promise<void>
  /** The row `id` is in the store, by this call or an earlier one. Synchronous; never throws. */
  readonly onStored?: (id: string, input: NcOutboxEnqueueInput) => void
}

/** What keeps a queued row back until its text is known. Its owner bounds every hold. */
export interface NcOutboxTextHold {
  readonly holds: (entry: NcOutboxEntry) => boolean
  /** The row with what is known by now; the same row when nothing is. */
  readonly worded: (entry: NcOutboxEntry) => NcOutboxEntry
}

/** One raised key of one addon, as the cancels in progress are held by. */
function raiseKey(ruleId: string, occurrenceKey: string | undefined): string {
  return `${ruleId}\u0000${occurrenceKey ?? ''}`
}

/** What one {@link NcOutbox.raiseRow} call did. */
export type NcRaiseRowResult =
  | { readonly status: 'queued' | 'duplicate'; readonly id: string }
  | { readonly status: 'failed'; readonly id: string; readonly error: string }

/** A raise whose row is being stored: a second raise of the id joins it, a cancel waits for it. */
interface NcRaiseInProgress {
  readonly ruleId: string
  readonly occurrenceKey: string | undefined
  readonly work: Promise<NcRaiseRowResult>
}

/** What {@link NcOutbox.cancelRaised} did for one occurrence key. */
export interface NcRaiseCancelResult {
  readonly status: 'cancelled' | 'already-sent' | 'sending' | 'not-found' | 'failed'
  readonly rows: number
}

/** The `lastError` prefix of a row that ended after one attempt because its target is sent-once (a group). */
export const NOT_RETRIED_SENT_ONCE = 'not retried: group target'
/** The `lastError` of a row cancelled because its rule was deleted (planning#1169). */
export const RULE_DELETED_REASON = 'rule-deleted'
/** A row's retry is logged on its first retry, then at most once per this window. */
const RETRY_LOG_EVERY_MS = 5 * 60_000
/** Bound on the retry-log memo; past it, entries of rows no longer pending are dropped. */
const RETRY_LOG_MAX_ENTRIES = 2048
const DEFAULT_BACKOFF_BASE_MS = 5_000
const DEFAULT_BACKOFF_CAP_MS = 300_000
const DEFAULT_MAX_ATTEMPTS = 8
/**
 * Deliveries in flight at once, at most — a memory and socket safety bound, not a policy. Hitting it is logged; the rows left over are picked up by the next tick.
 */
const MAX_IN_FLIGHT = 256
const DEFAULT_DRAIN_BATCH = MAX_IN_FLIGHT
/** A lane whose oldest due row is older than this is reported as a backlog. */
const BACKLOG_WARN_AGE_MS = 10 * 60_000
/** A backlogged lane is reported at most once per this window. */
const BACKLOG_WARN_EVERY_MS = 15 * 60_000
/**
 * A deliver that has not settled by now is SLOW: it is warned about, but the row stays in
 * flight and keeps its slot (it may still succeed, and a retry beside it would send twice).
 */
const DELIVERY_DEADLINE_MS = 120_000
/**
 * The hard ceiling: a deliver still unsettled this long is abandoned. Its slot is released and
 * the row counts as a failed attempt (normal backoff). Rare, and a bounded duplicate risk: the
 * abandoned send may still land, and the retry then sends again. Its late settle is ignored.
 */
const DELIVERY_ABANDON_MS = 600_000
/** Where a folded member's summary stands. */
type SummaryState =
  /** `audience`: who the summary was allowed to; each of them may see every member of it. */
  | { readonly kind: 'sent'; readonly audience?: readonly string[] }
  | { readonly kind: 'replaced'; readonly by: NonNullable<NcOutboxPayload['replacedBy']> }
  | { readonly kind: 'dead'; readonly error?: string }
  | { readonly kind: 'waiting' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'unreadable' }

function sentState(summary: NcOutboxEntry): SummaryState {
  const { audience } = summary.payload
  return { kind: 'sent', ...(audience !== undefined ? { audience } : {}) }
}

/** Every summary a folded member follows. */
export function memberSummaries(entry: NcOutboxEntry): readonly string[] {
  const { groupedInto, foldedSummaries } = entry.payload
  if (foldedSummaries !== undefined && foldedSummaries.length > 0) return foldedSummaries
  return groupedInto === undefined ? [] : [groupedInto]
}

/** One delivery lane: the rows one rule sends to one target. */
export interface NcOutboxLaneBacklog {
  readonly targetId: string
  readonly ruleId: string
  /** The camera of the lane's oldest due row (log tag). */
  readonly deviceId: number
  /** Rows of the lane still pending (waiting, backing off, or due). */
  readonly pending: number
  /** Age in ms of the oldest DUE row from its due time; `null` when nothing is due. */
  readonly oldestDueAgeMs: number | null
}

/** Dedup ids remembered at boot — bounded to recent rows (dedup horizon). */
const DEDUP_HYDRATE_WINDOW_MS = 7 * 24 * 3600_000

/** Rows per store write when an operator discards pending deliveries in bulk (the store refuses a batch over 1000). */
const DISCARD_WRITE_CHUNK = 500
/** Upper bound on store pages one discard walks (DISCARD_WRITE_CHUNK rows each). */
const DISCARD_STORE_MAX_PAGES = 2000

/** A failed enqueue id is kept this long for the lookup before the next write. */
const FAILED_ENQUEUE_ID_MAX_AGE_MS = 24 * 3_600_000

/** What a store lookup answered: the row, nothing, or nothing known (the read itself failed). */
type NcRowLookup =
  | { readonly kind: 'found'; readonly entry: NcOutboxEntry }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unknown'; readonly error: string }

export class NcOutbox {
  private readonly pending = new Map<string, NcOutboxEntry>()
  /** Every id ever enqueued within the dedup horizon (incl. sent/dead). */
  private readonly knownIds = new Set<string>()
  /** Ids whose last enqueue write failed: looked up in the store before the next attempt. */
  private readonly failedEnqueueIds = new Map<string, number>()
  /** The in-flight enqueue of a row id: the next caller of the same id waits for it. */
  private readonly idLocks = new Map<string, Promise<void>>()
  /** Rows the store refused whose owner has no tick to come back on (planning#1505). */
  readonly refusedRows: NcRefusedRowQueue
  /** Ids whose recipient-delete is in flight or done: a late send result writes nothing back. */
  private readonly deleting = new Map<
    string,
    { id: string; deviceId: number; data: Record<string, unknown> }
  >()
  /** The `outbox` records kind (events.db) — every node reaches it through `ctx.records`. */
  private readonly rows: RecordKindHandle<DurableLedgerBody>
  /** The `meta` records kind (dominevo.db): the boot-reconcile watermark. */
  private readonly meta: RecordKindHandle<DurableLedgerBody>
  private readonly logger: IScopedLogger
  private readonly deliver: NcOutboxDeps['deliver']
  private readonly now: () => number
  private readonly backoffBaseMs: number
  private readonly backoffCapMs: number
  private readonly maxAttempts: number
  private readonly heldLate = new NcHeldLateFiles()
  private readonly drainBatchSize: number
  private readonly targetConcurrencyLimit: (targetId: string) => number | null
  private readonly targetSentOnce: (targetId: string) => boolean
  private readonly ruleGone: (entry: NcOutboxEntry) => boolean | Promise<boolean>
  private readonly raiseSourceGone: (entry: NcOutboxEntry) => boolean | Promise<boolean>
  /** Raised rows cancelled while their send was in flight: a failure of that send is not retried. */
  private readonly cancelledInFlight = new Set<string>()
  /** The raise of a row id in progress: a second raise of the same id waits for its answer. */
  private readonly raising = new Map<string, NcRaiseInProgress>()
  /** The end of the cancel running on each raised key ({@link raiseKey}), while one runs. */
  private readonly cancelling = new Map<string, Promise<void>>()
  /** Row id -> when its last retry was logged. Evicted when the row settles. */
  private readonly retryLoggedAt = new Map<string, number>()
  /** Rows really delivered a moment ago: row id to delivery time (planning#1481). */
  private readonly deliveredLedger = new Map<string, number>()
  private readonly prepareDrain: (() => Promise<void>) | null
  private readonly deliveryAbandonMs: number
  private readonly deliveryDeadlineMs: number
  /** Attempts started and not yet finished, awaited by {@link idle}. */
  private readonly running = new Set<Promise<void>>()
  /** The frozen size of a waiting row's content, measured once per row. */
  private readonly contentBytes = new WeakMap<object, number>()
  private inFlightCapWarnedAt: number | null = null
  /** When `prepareDrain` failures were last warned, and how many have failed since. */
  private prepareWarnedAt: number | null = null
  private prepareFailuresSinceWarn = 0
  /** Failures since the last success, reported when the catalog answers again. */
  private prepareFailuresTotal = 0
  /** When each lane was last reported as backlogged (rate limit). */
  private readonly backlogWarnedAt = new Map<string, number>()
  /** Rows being attempted right now: the lane cap never drops one. */
  private readonly inFlight = new Set<string>()
  /** A summary that just went terminal, for the members resolved in the same breath. */
  private readonly justSettled = new Map<string, SummaryState>()
  private readonly onSent: NcOutboxDeps['onSent']
  private readonly textHold: NcOutboxTextHold | null
  private readonly reachability: NcReachabilityLedgers | null
  private readonly onStored: NcOutboxDeps['onStored']
  /**
   * Has {@link load} landed?
   *
   * The load moved OFF the boot critical path (see
   * `NotificationCenter.runBootBackfill`), so for the first seconds of a boot
   * the centre evaluates and enqueues with an EMPTY `knownIds` — and
   * `knownIds` is the dedup ledger. Until this flips, {@link enqueue} asks the
   * store itself instead. False is therefore not "the load failed", it is
   * "the horizon is not authoritative yet"; a load that FAILED leaves it false
   * forever, which keeps the per-enqueue guard on, which is exactly right.
   */
  private horizonLoaded = false

  constructor(deps: NcOutboxDeps) {
    this.onSent = deps.onSent
    this.onStored = deps.onStored
    this.rows = deps.records.kind(ncDurableRecordKinds.outbox)
    this.meta = deps.records.kind(ncDurableRecordKinds.meta)
    this.logger = deps.logger
    this.deliver = deps.deliver
    this.now = deps.now ?? ((): number => Date.now())
    this.backoffBaseMs = deps.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS
    this.backoffCapMs = deps.backoffCapMs ?? DEFAULT_BACKOFF_CAP_MS
    this.maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
    this.drainBatchSize = deps.drainBatchSize ?? DEFAULT_DRAIN_BATCH
    this.targetConcurrencyLimit = deps.targetConcurrencyLimit ?? ((): null => null)
    this.targetSentOnce = deps.targetSentOnce ?? ((): boolean => false)
    this.ruleGone = deps.ruleGone ?? ((): boolean => false)
    this.textHold = deps.textHold ?? null
    this.reachability = deps.reachability ?? null
    this.raiseSourceGone = deps.raiseSourceGone ?? ((): boolean => false)
    this.prepareDrain = deps.prepareDrain ?? null
    this.deliveryAbandonMs = deps.deliveryAbandonMs ?? DELIVERY_ABANDON_MS
    this.deliveryDeadlineMs = deps.deliveryDeadlineMs ?? DELIVERY_DEADLINE_MS
    this.refusedRows = new NcRefusedRowQueue({
      enqueue: (rows) => this.enqueue(rows),
      wanted: async (input) => !(await this.ruleGone(pendingFrom(input, this.now()))),
      forget: (ids) => {
        for (const id of ids) this.failedEnqueueIds.delete(id)
      },
      logger: this.logger,
      ...(deps.refusedRowGapsMs !== undefined ? { gapsMs: deps.refusedRowGapsMs } : {}),
    })
  }

  /**
   * Hydrate pending rows + the dedup id horizon. Best-effort.
   *
   * **Runs OFF the boot critical path** (2026-08-17: 743 rows over the UDS
   * store client, ~50 s, inside the `initialize()` that publishes the runner's
   * capability manifest). So it lands against a centre that has already been
   * evaluating, enqueueing and DELIVERING for as long as the query took — and
   * the rows it is holding are a snapshot taken before all of that.
   *
   * That is why an id this process already knows is SKIPPED rather than
   * applied. `knownIds` is only ever written by an in-process {@link enqueue}
   * or by this method, so an id already in it at apply time is one whose live
   * state (pending, or absent because it went terminal) is strictly newer than
   * the snapshot. Applying the snapshot over it would put a row that has
   * already been DELIVERED back into `pending`, and the operator would receive
   * the same notification twice.
   *
   * Nothing is lost by the same token: this method only ADDS to `pending`, so
   * a row enqueued while the query was in flight is untouched.
   */
  async load(): Promise<void> {
    try {
      const { rows } = await collectRecordPages(
        this.rows,
        { where: { createdAt: { gte: this.now() - DEDUP_HYDRATE_WINDOW_MS } } },
        100_000,
      )
      let superseded = 0
      let translated = 0
      for (const row of rows) {
        const entry = rowToEntry(row.id, row.data)
        // A row written before D694 under the record-id-only spelling: the id
        // it would have today joins the horizon too, so a replay of ITS record
        // (built with today's key) is still a dedup hit — and a different
        // record that reused the rowid is not. The row keeps its stored id.
        const current = entry === null ? null : this.translateLegacy(row.id, entry)
        // See the docblock: this process moved past this id while the query
        // was in flight, and RAM is the authority for it.
        if (this.knownIds.has(row.id) || (current !== null && this.knownIds.has(current))) {
          superseded += 1
          continue
        }
        this.knownIds.add(row.id)
        if (current !== null) {
          this.knownIds.add(current)
          translated += 1
        }
        if (entry !== null && entry.status === 'pending') this.pending.set(entry.id, entry)
      }
      this.horizonLoaded = true
      await this.reconcileFolded()
      this.logger.info('notification outbox loaded', {
        meta: { pending: this.pending.size, known: this.knownIds.size, superseded, translated },
      })
    } catch (err) {
      // The horizon stays COLD deliberately — every enqueue keeps asking the
      // store per id, which is slower and correct, rather than silently
      // becoming a centre with no dedup ledger at all.
      this.logger.warn('notification outbox load failed', { meta: { error: String(err) } })
    }
  }

  /** Is the dedup horizon authoritative? See {@link horizonLoaded}. */
  hydrated(): boolean {
    return this.horizonLoaded
  }

  pendingCount(): number {
    return this.pending.size
  }

  /** Pending rows the group window reloads after a restart. The in-memory map, not a fresh read. */
  pendingEntries(): readonly NcOutboxEntry[] {
    return [...this.pending.values()]
  }

  /**
   * {@link getEntry} for a caller that must tell "no such row" from "the read failed": the
   * failure is thrown, so nobody is told `unknown` because a store did not answer. A stored row
   * that does not parse is thrown too: only a missing row and a tombstone (the recipient deleted
   * the delivery) are `null`.
   */
  async readEntry(id: string): Promise<NcOutboxEntry | null> {
    const read = await this.readRowState(id)
    return read.state === 'held' ? read.entry : null
  }

  /**
   * {@link readEntry} for a caller that must also tell a delivery its recipient deleted (a
   * tombstone, a fact the hub holds) from a row that is not there. Throws as `readEntry` does.
   */
  async readRowState(id: string): Promise<NcOutboxRowState> {
    const pending = this.pending.get(id)
    if (pending !== undefined) return { state: 'held', entry: pending }
    const row = await this.rows.get(id)
    if (row === null) return { state: 'missing' }
    if (row.data['status'] === NC_OUTBOX_TOMBSTONE_STATUS) return { state: 'deleted' }
    const entry = rowToEntry(id, row.data)
    if (entry === null) throw new Error(`outbox row ${id} does not parse`)
    return { state: 'held', entry }
  }

  getPending(id: string): NcOutboxEntry | undefined {
    return this.pending.get(id)
  }

  /**
   * ONE delivery by its row id, pending or already stored; `null` when there is no such row.
   * A failed read is `null` too (the caller then says "unknown", it never acts on a guess).
   */
  async getEntry(id: string): Promise<NcOutboxEntry | null> {
    return this.pending.get(id) ?? (await this.readRow(id))
  }

  /**
   * Remove a delivery from history and the queue (the person deleted that notification), and
   * leave a TOMBSTONE under the same id: `{status:'deleted', deletedAt}`, no payload. The boot
   * reconcile replays persisted events through `enqueue`, which upserts, so a plain delete would
   * let the replay insert the row again after a restart and notify the person a second time.
   * The tombstone parses as no entry (`rowToEntry` refuses its status), so no read lists it;
   * `load` and the cold-horizon check still see the id, and `pruneBefore` collects it at the
   * same horizon as a sent row. It keeps the row's `createdAt` so it ages with it.
   * Returns whether a delivery was deleted; a failed write throws and removes nothing.
   */
  async deleteEntry(id: string): Promise<boolean> {
    const entry = await this.getEntry(id)
    if (entry === null) return false
    await this.buryRow(entry)
    this.logger.info('delivery record deleted by its recipient', {
      tags: { deviceId: entry.deviceId },
      meta: { id, ruleId: entry.ruleId, targetId: entry.targetId, status: entry.status },
    })
    return true
  }

  /** Replace a row by its tombstone; see {@link deleteEntry}. A failed write throws. */
  private async buryRow(entry: NcOutboxEntry): Promise<void> {
    const { id } = entry
    const tombstone = {
      id,
      deviceId: entry.deviceId,
      data: {
        ruleId: entry.ruleId,
        deviceId: entry.deviceId,
        status: NC_OUTBOX_TOMBSTONE_STATUS,
        createdAt: entry.createdAt,
        deletedAt: this.now(),
      },
    }
    // Marked BEFORE the first await below: a send that finishes while the tombstone is written
    // finds the mark and writes nothing back (`attempt`), and a row write already in flight is
    // answered by the tombstone again once it lands (`mutate`), so no late `sent` outlives it.
    this.deleting.set(id, tombstone)
    try {
      await this.rows.put(tombstone)
    } catch (err) {
      this.deleting.delete(id)
      throw err
    }
    this.heldLate.forget(id)
    this.pending.delete(id)
    this.retryLoggedAt.delete(id)
    this.knownIds.add(id)
  }

  /**
   * End a row nobody may be told about (planning#1589): it was sent to no one, so no word of it is
   * kept, in its own row or in the rows a summary stands for. A tombstone that cannot be written
   * leaves the row waiting, unsent, and the next attempt judges it again.
   */
  private async eraseRefused(entry: NcOutboxEntry, attempts: number, error: string): Promise<void> {
    const folded = [...this.pending.values()].filter((row) =>
      memberSummaries(row).includes(entry.id),
    )
    try {
      for (const row of [...folded, entry]) await this.buryRow(row)
    } catch (err) {
      this.logger.warn('outbox: a row nobody may be told about could not be erased, kept unsent', {
        tags: { deviceId: entry.deviceId },
        meta: { id: entry.id, ruleId: entry.ruleId, error: String(err) },
      })
      const kept: NcOutboxEntry = {
        ...entry,
        nextAttemptAt: this.now() + this.backoffMs(attempts),
        updatedAt: this.now(),
        lastError: error,
      }
      this.pending.set(entry.id, kept)
      await this.mutate(kept)
      return
    }
    this.logger.info('outbox entry erased: nobody may be told about its subject', {
      tags: { deviceId: entry.deviceId },
      meta: {
        ruleId: entry.ruleId,
        targetId: entry.targetId,
        attempts,
        error,
        rows: folded.length + 1,
      },
    })
  }

  /**
   * Whether this id is already in the dedup horizon (pending, sent or dead).
   * A group-window restart uses it to see a summary that already left `pending`.
   */
  hasEntry(id: string): boolean {
    return this.knownIds.has(id)
  }

  /**
   * Write a group-window summary and mark the held rows folded into it, in one
   * `putMany`. A crash before the write leaves both unwritten; a second call
   * finds the summary already known and only finishes the rows still held.
   * Returns the summary id, or `null` when there is nothing to commit.
   */
  async commitGrouped(
    summaries: readonly NcOutboxEnqueueInput[],
    heldIds: readonly string[],
    rendered: ReadonlyMap<string, NcRenderedMemberText> = new Map(),
  ): Promise<string | null> {
    const first = summaries[0]
    if (first === undefined) return null
    const summaryId = outboxEntryId(first)
    const summaryIds: [string, ...string[]] = [
      summaryId,
      ...summaries.slice(1).map((input) => outboxEntryId(input)),
    ]
    const now = this.now()
    const toInsert: NcOutboxEntry[] = []
    const held = heldIds.flatMap((id) => {
      const row = this.pending.get(id)
      return row === undefined ? [] : [row]
    })
    for (const raw of summaries) {
      const input = coveredSummary(raw, held, now)
      const id = outboxEntryId(input)
      if (this.knownIds.has(id)) continue
      if (!this.horizonLoaded && (await this.alreadyStored(id, input))) {
        this.knownIds.add(id)
        continue
      }
      toInsert.push(pendingFrom(input, now))
    }
    const settled: NcOutboxEntry[] = []
    for (const id of heldIds) {
      const entry = this.pending.get(id)
      if (entry === undefined) continue
      settled.push(foldedInto(entry, summaryIds, now, rendered.get(id)))
    }
    // Every held row was settled meanwhile (an operator discard): no summary for nothing.
    if (heldIds.length > 0 && settled.length === 0 && toInsert.length > 0) return null
    const writes = [...toInsert, ...settled]
    if (writes.length > 0) await this.rows.putMany(writes.map((entry) => outboxPut(entry)))
    for (const entry of toInsert) {
      this.knownIds.add(entry.id)
      this.pending.set(entry.id, entry)
    }
    for (const entry of settled) this.pending.set(entry.id, entry)
    // A summary that was already terminal (the restart path) resolves its members now.
    await this.reconcileMembers(settled.map((entry) => entry.id))
    return summaryId
  }

  /** The window ended with one delivery: send this row unchanged. */
  async releaseGroupHold(id: string): Promise<void> {
    const entry = this.pending.get(id)
    if (entry === undefined || entry.payload.groupHold === undefined) return
    const { groupHold: _held, ...payload } = entry.payload
    // planning#1481: the window ending never shortens a replace hold - the later of the two wins.
    const holdEnds = entry.createdAt + coverHoldMs(entry.payload.replacers ?? [])
    const released: NcOutboxEntry = {
      ...entry,
      payload,
      nextAttemptAt: Math.max(this.now(), holdEnds),
      updatedAt: this.now(),
    }
    this.pending.set(id, released)
    await this.mutate(released)
  }

  /**
   * The window folded this row into `summaryId`. It is history (sent) and it
   * was not handed to a notifier. The summary row is the notification.
   */
  async settleGrouped(
    id: string,
    summaryId: string,
    rendered?: NcRenderedMemberText,
  ): Promise<void> {
    const entry = this.pending.get(id)
    if (entry === undefined) return
    const folded = foldedInto(entry, [summaryId], this.now(), rendered)
    this.pending.set(id, folded)
    await this.mutate(folded)
    // The summary may already be terminal (a restart finishing a window it had written).
    await this.reconcileMembers([id])
  }

  /** Where a summary stands, from the live map first, then the store. */
  private async summaryState(summaryId: string): Promise<SummaryState> {
    if (this.pending.has(summaryId)) return { kind: 'waiting' }
    const known = this.justSettled.get(summaryId)
    if (known !== undefined) return known
    let row: NcOutboxEntry | null
    try {
      const stored = await this.rows.get(summaryId)
      row = stored === null ? null : rowToEntry(summaryId, stored.data)
    } catch (err) {
      this.logger.warn('outbox: a summary row could not be read — its folded members wait', {
        meta: { summaryId, error: String(err) },
      })
      return { kind: 'unreadable' }
    }
    if (row === null) return { kind: 'missing' }
    if (row.status === 'sent') {
      return row.payload.replacedBy !== undefined
        ? { kind: 'replaced', by: row.payload.replacedBy }
        : sentState(row)
    }
    if (row.status === 'dead') {
      return row.lastError !== undefined ? { kind: 'dead', error: row.lastError } : { kind: 'dead' }
    }
    return { kind: 'waiting' }
  }

  /** The summary of this fold went terminal: its members may now follow. */
  private async resolveFolded(summaryId: string, state: SummaryState): Promise<void> {
    this.justSettled.set(summaryId, state)
    try {
      const ids = [...this.pending.values()]
        .filter((e) => memberSummaries(e).includes(summaryId))
        .map((e) => e.id)
      await this.reconcileMembers(ids)
    } finally {
      this.justSettled.delete(summaryId)
    }
  }

  /**
   * Settle each folded member the summaries it follows have decided. Waiting or unreadable
   * summary: the member stays pending. A summary row that is gone: the notification it stood
   * for can no longer be proved delivered, so the member dies, with a reason, in the log.
   */
  private async reconcileMembers(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      const member = this.pending.get(id)
      if (member === undefined || member.payload.groupedInto === undefined) continue
      if (member.payload.groupHold !== undefined) continue
      const states: SummaryState[] = []
      for (const summaryId of memberSummaries(member))
        states.push(await this.summaryState(summaryId))
      if (states.some((st) => st.kind === 'waiting' || st.kind === 'unreadable')) continue
      const failed = states.find((st) => st.kind === 'dead' || st.kind === 'missing')
      let error: string | undefined
      if (failed?.kind === 'dead') {
        error = failed.error ?? 'the summary it was folded into was not delivered'
      } else if (failed?.kind === 'missing') {
        error = 'the summary it was folded into is gone'
        this.logger.warn('outbox: a folded delivery lost its summary — marked dead', {
          tags: { deviceId: member.deviceId },
          meta: { id: member.id, ruleId: member.ruleId, targetId: member.targetId },
        })
      }
      const replaced = states.find((st) => st.kind === 'replaced')
      const judged = states.find((st) => st.kind === 'sent' && st.audience !== undefined)
      const done: NcOutboxEntry = {
        ...member,
        status: failed === undefined ? 'sent' : 'dead',
        updatedAt: this.now(),
        ...(error !== undefined ? { lastError: error } : {}),
        ...(failed === undefined && replaced?.kind === 'replaced'
          ? { payload: { ...member.payload, replacedBy: replaced.by } }
          : failed === undefined && judged?.kind === 'sent' && judged.audience !== undefined
            ? { payload: { ...member.payload, audience: judged.audience } }
            : {}),
      }
      this.pending.delete(member.id)
      await this.mutate(done)
    }
  }

  /** Boot: members whose summaries already went terminal while this process was down. */
  private async reconcileFolded(): Promise<void> {
    const ids = [...this.pending.values()]
      .filter((e) => e.payload.groupedInto !== undefined && e.payload.groupHold === undefined)
      .map((e) => e.id)
    await this.reconcileMembers(ids)
  }

  /**
   * Every row still pending becomes `dead` (`lastError: reason`): of `ruleId`, or of every rule
   * when `ruleId` is undefined — deliveries, group-window summaries and the members folded into
   * them alike. Rows already `sent` / `dead` are not touched. Returns how many were discarded.
   *
   * Two sources: the rows in memory, and the rows the store still calls `pending` that this
   * process never loaded (see {@link discardStoredPending}). `mayCount`: the rows the answer may
   * speak of; the others are discarded all the same.
   */
  async discardPending(
    ruleId: string | undefined,
    reason: string,
    mayCount: (row: OwnedRow) => boolean = () => true,
  ): Promise<number> {
    const now = this.now()
    const dead: NcOutboxEntry[] = []
    const originals = new Map<string, NcOutboxEntry>()
    const refiled: NcOutboxEntry[] = []
    for (const entry of this.pending.values()) {
      if (ruleId !== undefined && entry.ruleId !== ruleId) continue
      originals.set(entry.id, entry)
      const early = endedEarly(entry, now, reason)
      const ended = this.heldLate.into(early)
      if (ended !== early) refiled.push(ended)
      dead.push(ended)
    }
    // Out of `pending` BEFORE the write: an attempt finishing during it sees a settled row and
    // writes nothing over the discard.
    for (const entry of dead) {
      this.pending.delete(entry.id)
      this.retryLoggedAt.delete(entry.id)
    }
    let written = 0
    try {
      for (let i = 0; i < dead.length; i += DISCARD_WRITE_CHUNK) {
        const chunk = dead.slice(i, i + DISCARD_WRITE_CHUNK)
        await this.rows.putMany(chunk.map((entry) => outboxPut(entry)))
        written += chunk.length
      }
    } catch (err) {
      // The chunks already written stay dead; the others were not written and are pending again.
      for (const entry of dead.slice(written)) {
        const original = originals.get(entry.id)
        if (original !== undefined && !this.pending.has(original.id)) {
          this.pending.set(original.id, original)
        }
      }
      throw err
    }
    for (const entry of refiled) {
      this.heldLate.forget(entry.id)
      await this.notifySent(entry)
    }
    return (
      dead.filter(mayCount).length +
      (await this.discardStoredPending(ruleId, reason, now, mayCount))
    )
  }

  /**
   * A deleted rule cancels its pending rows (planning#1169): `dead`, `lastError`
   * {@link RULE_DELETED_REASON}. One line per rule with the count, so the cancel is never silent.
   */
  async cancelRule(ruleId: string): Promise<number> {
    const cancelled = await this.discardPending(ruleId, RULE_DELETED_REASON)
    this.logger.info('rule deleted — its pending deliveries cancelled', {
      meta: { ruleId, cancelled, reason: RULE_DELETED_REASON },
    })
    return cancelled
  }

  /**
   * The rows the store still calls `pending` that this process never loaded: the boot reads at
   * most its load limit, so a backlog bigger than that (or one not loaded yet right after a
   * respawn) sits in the store unseen and would be sent hours late. Paged by status, newest
   * first, until the store answers with none; bounded so a write that does not take cannot loop.
   */
  private async discardStoredPending(
    ruleId: string | undefined,
    reason: string,
    now: number,
    mayCount: (row: OwnedRow) => boolean,
  ): Promise<number> {
    let discarded = 0
    // ONE keyset walk over the store's pending rows: a row this process cannot parse stays
    // pending, so re-asking from the top would return it again and never get past it. The sweep
    // ends when the store has no further page, not when a page held nothing discardable.
    let cursor: string | undefined
    for (let page = 0; page < DISCARD_STORE_MAX_PAGES; page += 1) {
      const result = await this.rows.query({
        where: {
          status: 'pending',
          ...(ruleId !== undefined ? { ruleId } : {}),
          createdAt: { gte: RANGE_FLOOR },
        },
        desc: true,
        limit: Math.min(RECORD_QUERY_MAX, DISCARD_WRITE_CHUNK),
        ...(cursor !== undefined ? { cursor } : {}),
      })
      const dead: NcOutboxEntry[] = []
      for (const row of result.records) {
        const entry = rowToEntry(row.id, row.data)
        if (entry === null || entry.status !== 'pending' || this.pending.has(entry.id)) continue
        dead.push(endedEarly(entry, now, reason))
      }
      if (dead.length > 0) {
        await this.rows.putMany(dead.map((entry) => outboxPut(entry)))
        discarded += dead.filter(mayCount).length
      }
      if (result.nextCursor === null) break
      cursor = result.nextCursor
    }
    return discarded
  }

  /** A muted device is not in the summary. The row is finished and was not sent. */
  async dropHeld(id: string, reason: string): Promise<void> {
    const entry = this.pending.get(id)
    if (entry === undefined) return
    const dead: NcOutboxEntry = {
      ...entry,
      status: 'dead',
      updatedAt: this.now(),
      lastError: reason,
    }
    this.pending.delete(id)
    this.retryLoggedAt.delete(id)
    await this.mutate(dead)
    this.logger.info('group window dropped a held delivery', {
      tags: { deviceId: entry.deviceId },
      meta: { id, ruleId: entry.ruleId, targetId: entry.targetId, reason },
    })
  }

  /**
   * Durably enqueue a batch of delivery intents. Answers one entry per input
   * (planning#1505): `queued` (this call wrote it, or adopted a write that landed after a
   * reported failure), `duplicate` (a dedup-key hit, a silent no-op) and `failed` (the store
   * refused). A failed id is NOT remembered as known, so the caller's next attempt tries again
   * — after looking up whether the write landed after all. Called in the SAME persist moment
   * as the triggering record write.
   */
  async enqueue(inputs: readonly NcOutboxEnqueueInput[]): Promise<NcEnqueueResult> {
    const now = this.now()
    this.pruneFailedIds(now)
    let inserted = 0
    const rows: NcEnqueueRowResult[] = []
    for (const input of inputs) {
      const id = outboxEntryId(input)
      // One row id is looked up and written by ONE caller at a time: a retry and a later event
      // that build the same id must not both pass the "absent" lookup and both write, which
      // would put a row already SENT back to pending.
      const row = await this.withIdLock(id, () => this.enqueueOne(input, id, now))
      if (row.status === 'queued') inserted += 1
      if (row.status !== 'failed') this.onStored?.(id, input)
      rows.push(row)
    }
    return { inserted, rows }
  }

  /** Run `work` after every earlier holder of the same row id has finished. */
  private async withIdLock<T>(id: string, work: () => Promise<T>): Promise<T> {
    const before = this.idLocks.get(id) ?? Promise.resolve()
    let release: () => void = () => undefined
    const mine = new Promise<void>((resolve) => {
      release = resolve
    })
    const tail = before.then(() => mine)
    this.idLocks.set(id, tail)
    await before
    try {
      return await work()
    } finally {
      release()
      if (this.idLocks.get(id) === tail) this.idLocks.delete(id)
    }
  }

  /** Failed ids older than a day are forgotten: no producer is still waiting on them. */
  private pruneFailedIds(now: number): void {
    for (const [id, failedAt] of this.failedEnqueueIds) {
      if (now - failedAt > FAILED_ENQUEUE_ID_MAX_AGE_MS) this.failedEnqueueIds.delete(id)
    }
  }

  private async enqueueOne(
    input: NcOutboxEnqueueInput,
    id: string,
    now: number,
  ): Promise<NcEnqueueRowResult> {
    if (this.knownIds.has(id)) return { id, status: 'duplicate' }
    if (this.failedEnqueueIds.has(id)) {
      const looked = await this.lookupRow(id)
      if (looked.kind === 'unknown') {
        // The store cannot say whether the earlier write landed. Writing again would put a row that
        // may already have been SENT back to pending, so the answer stays `failed`.
        this.logger.warn('outbox enqueue could not confirm an earlier write — stays failed', {
          tags: { deviceId: input.deviceId },
          meta: { id, ruleId: input.ruleId, targetId: input.targetId, error: looked.error },
        })
        return {
          id,
          status: 'failed',
          error: `the earlier write could not be confirmed: ${looked.error}`,
        }
      }
      if (looked.kind === 'found') {
        // The write the store reported as failed did land: adopt it as it is.
        const landed = looked.entry
        this.failedEnqueueIds.delete(id)
        this.knownIds.add(id)
        if (landed.status === 'pending') this.pending.set(id, landed)
        this.logger.info('outbox enqueue adopted a row whose write had been reported failed', {
          tags: { deviceId: input.deviceId },
          meta: { id, ruleId: input.ruleId, targetId: input.targetId },
        })
        return { id, status: 'queued' }
      }
    }
    if (!this.horizonLoaded && (await this.alreadyStored(id, input))) {
      // Not a loss: the row is already there, in whatever state it reached.
      this.knownIds.add(id)
      this.logger.info('outbox enqueue deduped against the store — the horizon is still cold', {
        tags: { deviceId: input.deviceId },
        meta: { id, ruleId: input.ruleId, targetId: input.targetId },
      })
      return { id, status: 'duplicate' }
    }
    const entry = pendingFrom(input, now)
    try {
      await this.persist(entry)
      this.failedEnqueueIds.delete(id)
      this.knownIds.add(id)
      // The answer it waits for may have come during the write.
      this.pending.set(id, this.textHold?.worded(entry) ?? entry)
      return { id, status: 'queued' }
    } catch (err) {
      // The id stays UNKNOWN: remembering it made the producer's next attempt a "duplicate"
      // of a row that was never stored (a lost calendar digest, logged as delivered).
      this.failedEnqueueIds.set(id, now)
      this.logger.warn('outbox enqueue persist failed', {
        tags: { deviceId: input.deviceId },
        meta: { id, ruleId: input.ruleId, targetId: input.targetId, error: String(err) },
      })
      return { id, status: 'failed', error: String(err) }
    }
  }

  // ── Raised rows (planning#1504) ───────────────────────────────────

  /**
   * Store one row an addon raised and say what happened to THIS call: `queued`, `duplicate` (the
   * key is already there, in whatever state it reached) or `failed` (not stored: raise again).
   * A failed write is never remembered as known, and a store that cannot answer whether the row
   * exists is `failed`, never a guess. A key its addon cancelled before anything left is stored
   * again with the new words.
   */
  async raiseRow(input: NcOutboxEnqueueInput): Promise<NcRaiseRowResult> {
    const id = outboxEntryId(input)
    // A cancel of this key that is still writing ends first: the raise then finds the key
    // cancelled, and is new. Asked again after every wait, until none is running.
    const key = raiseKey(input.ruleId, input.payload.raise?.occurrenceKey)
    let cancel = this.cancelling.get(key)
    while (cancel !== undefined) {
      await cancel
      cancel = this.cancelling.get(key)
    }
    const running = this.raising.get(id)
    if (running !== undefined) {
      const first = await running.work
      return first.status === 'failed' ? first : { status: 'duplicate', id }
    }
    const work = this.raiseRowOnce(input, id).finally(() => {
      this.raising.delete(id)
    })
    this.raising.set(id, {
      ruleId: input.ruleId,
      occurrenceKey: input.payload.raise?.occurrenceKey,
      work,
    })
    return work
  }

  private async raiseRowOnce(input: NcOutboxEnqueueInput, id: string): Promise<NcRaiseRowResult> {
    if (this.pending.has(id)) return { status: 'duplicate', id }
    // The store is asked every time: what this process remembers covers only the rows the boot
    // reloaded, and a key sent before that window is still a key that was sent.
    let row: Awaited<ReturnType<RecordKindHandle<DurableLedgerBody>['get']>>
    try {
      row = await this.rows.get(id)
    } catch (err) {
      this.logger.warn('raised row not stored: the outbox could not be read', {
        tags: { deviceId: input.deviceId },
        meta: { id, ruleId: input.ruleId, targetId: input.targetId, error: String(err) },
      })
      return { status: 'failed', id, error: `the outbox could not be read: ${String(err)}` }
    }
    if (row !== null) {
      const stored = rowToEntry(id, row.data)
      const neverLeft =
        stored !== null &&
        stored.status === 'dead' &&
        stored.lastError === RAISE_CANCELLED &&
        stored.attempts === 0
      if (!neverLeft) {
        this.knownIds.add(id)
        return { status: 'duplicate', id }
      }
    } else if (this.knownIds.has(id)) {
      return { status: 'duplicate', id }
    }
    const entry = pendingFrom(input, this.now())
    try {
      await this.persist(entry)
    } catch (err) {
      this.logger.warn('raised row not stored: the outbox refused the write', {
        tags: { deviceId: input.deviceId },
        meta: { id, ruleId: input.ruleId, targetId: input.targetId, error: String(err) },
      })
      return { status: 'failed', id, error: String(err) }
    }
    this.knownIds.add(id)
    this.pending.set(id, entry)
    return { status: 'queued', id }
  }

  /**
   * Cancel every row one addon raised under one occurrence key (`ruleId` is the addon's, so
   * another addon's key is never found). A waiting row ends `dead`, {@link RAISE_CANCELLED}; a
   * row being sent is left to finish and, if that send fails, is not tried again. `rows` counts
   * every row the key covers, in memory and in the store.
   *
   * A raise of the key still being stored is waited for first, so its row is cancelled and not
   * missed; a raise that arrives while the cancel writes waits for it in turn ({@link raiseRow}),
   * and a second cancel of the key runs after the first. A raise that writes several rows is
   * kept whole by its caller (`NcRaiseProvider`, one key at a time). A row is judged as it is when its turn comes, never as it was when the cancel began:
   * one that left while an earlier row was being written is counted as sent and left alone.
   */
  async cancelRaised(ruleId: string, occurrenceKey: string): Promise<NcRaiseCancelResult> {
    const key = raiseKey(ruleId, occurrenceKey)
    const earlier = this.cancelling.get(key)
    const work = (earlier ?? Promise.resolve()).then(() =>
      this.cancelRaisedOnce(ruleId, occurrenceKey),
    )
    // What a raise of the key waits for: the end of the cancel, whatever it answered.
    const ended = work.then(
      () => undefined,
      () => undefined,
    )
    this.cancelling.set(key, ended)
    try {
      return await work
    } finally {
      if (this.cancelling.get(key) === ended) this.cancelling.delete(key)
    }
  }

  private async cancelRaisedOnce(
    ruleId: string,
    occurrenceKey: string,
  ): Promise<NcRaiseCancelResult> {
    const storing = [...this.raising.values()].filter(
      (raise) => raise.ruleId === ruleId && raise.occurrenceKey === occurrenceKey,
    )
    // A raise answers its own caller; here only its end matters.
    await Promise.all(storing.map((raise) => raise.work.catch(() => undefined)))
    const now = this.now()
    const mine = (entry: NcOutboxEntry): boolean =>
      entry.ruleId === ruleId && raiseOf(entry)?.occurrenceKey === occurrenceKey
    const seen = new Set<string>()
    let sending = 0
    let cancelled = 0
    let sent = 0
    let failed = false
    const end = async (entry: NcOutboxEntry): Promise<void> => {
      const dead: NcOutboxEntry = {
        ...entry,
        status: 'dead',
        updatedAt: now,
        lastError: RAISE_CANCELLED,
      }
      this.pending.delete(entry.id)
      this.retryLoggedAt.delete(entry.id)
      try {
        await this.rows.put(outboxPut(dead))
        cancelled += 1
      } catch (err) {
        // Not written: the row is waiting again, and the caller is told to cancel again.
        if (entry.status === 'pending' && !this.pending.has(entry.id)) {
          this.pending.set(entry.id, entry)
        }
        failed = true
        this.logger.warn('raised row not cancelled: the outbox refused the write', {
          tags: { deviceId: entry.deviceId },
          meta: { id: entry.id, ruleId, targetId: entry.targetId, error: String(err) },
        })
      }
    }
    const waiting = [...this.pending.values()].filter(mine).map((entry) => entry.id)
    for (const id of waiting) {
      // Taken again after every await: the row may have been sent, or changed, meanwhile. One
      // that is no longer waiting is left to the store read below, which says how it ended.
      const entry = this.pending.get(id)
      if (entry === undefined) continue
      seen.add(id)
      if (this.inFlight.has(id)) {
        this.cancelledInFlight.add(id)
        sending += 1
        continue
      }
      await end(entry)
    }
    try {
      const { rows } = await collectRecordPages(
        this.rows,
        { where: { ruleId, createdAt: { gte: now - DEDUP_HYDRATE_WINDOW_MS } } },
        NC_OUTBOX_RECENT_QUERY_LIMIT,
      )
      for (const row of rows) {
        const entry = rowToEntry(row.id, row.data)
        if (entry === null || seen.has(entry.id) || !mine(entry)) continue
        seen.add(entry.id)
        // Still being settled by its own attempt: the store does not say yet how it ended.
        if (this.inFlight.has(entry.id)) {
          if (this.pending.has(entry.id)) this.cancelledInFlight.add(entry.id)
          sending += 1
        }
        // A waiting row this process never loaded (the boot has not read it yet).
        else if (entry.status === 'pending') await end(entry)
        else if (entry.status === 'sent') sent += 1
        else cancelled += 1
      }
    } catch (err) {
      failed = true
      this.logger.warn('raised key not fully cancelled: the outbox could not be read', {
        // What the rows were about is unknown here, so the key is written as if it named it.
        meta: {
          ruleId,
          occurrenceKey: loggedOccurrenceKey(occurrenceKey, true),
          error: String(err),
        },
      })
    }
    const status: NcRaiseCancelResult['status'] = failed
      ? 'failed'
      : sending > 0
        ? 'sending'
        : cancelled > 0
          ? 'cancelled'
          : sent > 0
            ? 'already-sent'
            : 'not-found'
    this.logger.info('raised notification cancel', {
      meta: { ruleId, occurrenceKey, status, rows: seen.size, cancelled, sending, sent },
    })
    return { status, rows: seen.size }
  }

  /** The source-gone question, never allowed to cost a send: a throw is "not known gone". */
  private async isRaiseSourceGone(entry: NcOutboxEntry): Promise<boolean> {
    try {
      return await this.raiseSourceGone(entry)
    } catch (err) {
      this.logger.warn('raised row kept: its addon state could not be read', {
        tags: { deviceId: entry.deviceId },
        meta: { id: entry.id, ruleId: entry.ruleId, error: String(err) },
      })
      return false
    }
  }

  /** End a raised row that was not sent, with its reason on the row and in the log. */
  private async endRaised(entry: NcOutboxEntry, attempts: number, reason: string): Promise<void> {
    const dead: NcOutboxEntry = {
      ...entry,
      status: 'dead',
      attempts,
      updatedAt: this.now(),
      lastError: reason,
    }
    this.pending.delete(entry.id)
    this.retryLoggedAt.delete(entry.id)
    this.cancelledInFlight.delete(entry.id)
    await this.mutate(dead)
    this.logger.warn('raised notification not sent', {
      tags: { deviceId: entry.deviceId },
      meta: { id: entry.id, ruleId: entry.ruleId, targetId: entry.targetId, attempts, reason },
    })
  }

  /**
   * A raised row past its `notAfter`. Nobody reached: `dead`, {@link RAISE_TOO_LATE}. A group
   * some member of which already got it: `sent`, with the members left out named.
   */
  private async endRaisedLate(
    entry: NcOutboxEntry,
    attempts: number,
    retry: NcMemberRetry | undefined,
    error?: string,
  ): Promise<void> {
    if (retry?.reached !== true) {
      await this.endRaised(entry, attempts, RAISE_TOO_LATE)
      return
    }
    const unreached = `${RAISE_TOO_LATE}: ${error ?? entry.lastError ?? retry.members.join(', ')}`
    const sent: NcOutboxEntry = {
      ...entry,
      status: 'sent',
      attempts,
      updatedAt: this.now(),
      lastError: unreached,
    }
    this.pending.delete(entry.id)
    this.retryLoggedAt.delete(entry.id)
    this.cancelledInFlight.delete(entry.id)
    await this.mutate(sent)
    await this.notifySent(sent)
    this.logger.warn('raised notification sent late to part of its group', {
      tags: { deviceId: entry.deviceId },
      meta: { id: entry.id, ruleId: entry.ruleId, targetId: entry.targetId, unreached },
    })
  }

  /** Every row one addon raised that was created since `sinceMs`, pending ones included. */
  async raisedSince(ruleId: string, sinceMs: number): Promise<readonly NcOutboxEntry[]> {
    const { rows } = await collectRecordPages(
      this.rows,
      { where: { ruleId, createdAt: { gte: sinceMs } } },
      NC_OUTBOX_RECENT_QUERY_LIMIT,
    )
    const out = new Map<string, NcOutboxEntry>()
    for (const row of rows) {
      const entry = rowToEntry(row.id, row.data)
      if (entry !== null && raiseOf(entry) !== undefined) out.set(entry.id, entry)
    }
    for (const entry of this.pending.values()) {
      if (entry.ruleId === ruleId && raiseOf(entry) !== undefined && entry.createdAt >= sinceMs) {
        out.set(entry.id, entry)
      }
    }
    return [...out.values()]
  }

  /**
   * The addons that have a raised row waiting and were on the roster when they raised it: the
   * ones whose removal would end a row. Empty when no such row waits.
   */
  raisedPendingSources(): readonly string[] {
    const addons = new Set<string>()
    for (const entry of this.pending.values()) {
      const raise = raiseOf(entry)
      if (raise?.sourceListed === true) addons.add(raise.addonId)
    }
    return [...addons]
  }

  /** How many rows of one addon are still waiting, as this process holds them. */
  raisedPendingCount(ruleId: string): number {
    let count = 0
    for (const entry of this.pending.values()) {
      if (entry.ruleId === ruleId && raiseOf(entry) !== undefined) count += 1
    }
    return count
  }

  /**
   * Bytes of notification content in the rows one addon raised that still wait, as each is
   * frozen. A row that left no longer counts: its content is a file of its own by then.
   */
  raisedPendingContentBytes(ruleId: string): number {
    let bytes = 0
    for (const entry of this.pending.values()) {
      if (entry.ruleId !== ruleId) continue
      for (const part of [entry.payload.content, raiseOf(entry)?.blocks]) {
        if (part === undefined || raiseOf(entry) === undefined) continue
        let size = this.contentBytes.get(part)
        if (size === undefined) {
          size = Buffer.byteLength(JSON.stringify(part), 'utf8')
          this.contentBytes.set(part, size)
        }
        bytes += size
      }
    }
    return bytes
  }

  /**
   * A text hold ended: the waiting rows take what is known now, in memory (the row is written
   * with it when it is sent). A row already in flight keeps the text it left with.
   */
  rewordPending(): void {
    if (this.textHold === null) return
    for (const entry of [...this.pending.values()]) {
      if (this.inFlight.has(entry.id)) continue
      const worded = this.textHold.worded(entry)
      if (worded !== entry) this.pending.set(entry.id, worded)
    }
  }

  /** Resolves when every attempt started so far has finished (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.all([...this.running])
  }

  private warnInFlightBound(): void {
    const now = this.now()
    if (
      this.inFlightCapWarnedAt !== null &&
      now - this.inFlightCapWarnedAt < BACKLOG_WARN_EVERY_MS
    ) {
      return
    }
    this.inFlightCapWarnedAt = now
    this.logger.warn('outbox in-flight bound reached — deliveries wait for a free slot', {
      meta: { inFlight: this.inFlight.size, bound: MAX_IN_FLIGHT },
    })
  }

  /**
   * Refresh the target limits. A failure never stops the drain (the last known limits stay),
   * and is warned once per {@link BACKLOG_WARN_EVERY_MS} with the failures counted since.
   */
  private async runPrepareDrain(prepare: () => Promise<void>): Promise<void> {
    try {
      await prepare()
    } catch (err) {
      this.prepareFailuresSinceWarn += 1
      this.prepareFailuresTotal += 1
      const now = this.now()
      if (this.prepareWarnedAt === null || now - this.prepareWarnedAt >= BACKLOG_WARN_EVERY_MS) {
        this.prepareWarnedAt = now
        this.logger.warn('outbox drain: preparing the target limits failed', {
          meta: { error: String(err), failures: this.prepareFailuresSinceWarn },
        })
        this.prepareFailuresSinceWarn = 0
      }
      return
    }
    if (this.prepareFailuresTotal > 0) {
      this.logger.info('outbox drain: target limits reachable again', {
        meta: { failures: this.prepareFailuresTotal },
      })
    }
    this.prepareFailuresSinceWarn = 0
    this.prepareFailuresTotal = 0
    this.prepareWarnedAt = null
  }

  /** Start one attempt now; `null` when the row already runs or the in-flight bound is hit. */
  private startAttempt(entry: NcOutboxEntry): Promise<void> | null {
    if (this.inFlight.has(entry.id)) return null
    if (this.inFlight.size >= MAX_IN_FLIGHT) {
      this.warnInFlightBound()
      return null
    }
    this.inFlight.add(entry.id)
    const run: Promise<void> = this.attempt(entry)
      .catch((err: unknown) => {
        this.logger.warn('outbox attempt failed unexpectedly', {
          tags: { deviceId: entry.deviceId },
          meta: { id: entry.id, error: String(err) },
        })
      })
      .finally(() => {
        this.inFlight.delete(entry.id)
        this.running.delete(run)
      })
    this.running.add(run)
    return run
  }

  /**
   * One drain pass: start EVERY due row that is not already in flight (at most
   * {@link drainBatchSize} in flight overall) and wait for those attempts. Nothing is
   * serialised. A target with a concurrency limit starts only as many rows as it has free
   * slots; the rest wait for a later tick. There is no single-flight: a tick never waits for
   * a slow delivery of an earlier one, and the in-flight set keeps a row from being started
   * twice. The lane round-robin decides the START ORDER, so a bound never favours a flood.
   */
  async drainOnce(): Promise<void> {
    if (this.prepareDrain !== null) await this.runPrepareDrain(this.prepareDrain)
    const now = this.now()
    this.reportBacklog(now)
    const room = this.drainBatchSize - this.inFlight.size
    if (room <= 0) {
      this.warnInFlightBound()
      return
    }
    const inFlightByTarget = new Map<string, number>()
    for (const id of this.inFlight) {
      const row = this.pending.get(id)
      if (row !== undefined) {
        inFlightByTarget.set(row.targetId, (inFlightByTarget.get(row.targetId) ?? 0) + 1)
      }
    }
    const batch = pickFairBatch(this.dueLanes(now), room, (targetId) => {
      const limit = this.targetConcurrencyLimit(targetId)
      return limit === null
        ? Number.POSITIVE_INFINITY
        : limit - (inFlightByTarget.get(targetId) ?? 0)
    })
    // The bound, not the work, ended this pick: say so (rate-limited).
    if (batch.length >= room) this.warnInFlightBound()
    const started: Promise<void>[] = []
    for (const entry of batch) {
      const run = this.startAttempt(entry)
      if (run === null) break
      started.push(run)
    }
    await Promise.all(started)
  }

  /**
   * The backlog of every lane that still has a deliverable pending row. The age is that of the
   * oldest DUE row from its due time, so a row backing off after a failure is not "waiting".
   * Read by the drain's backlog warn; no action exposes it.
   */
  backlog(): readonly NcOutboxLaneBacklog[] {
    const now = this.now()
    const lanes = new Map<string, { pending: number; oldestDue: NcOutboxEntry | null }>()
    for (const entry of this.pending.values()) {
      if (!isLaneRow(entry)) continue
      const key = laneKey(entry)
      const lane = lanes.get(key) ?? { pending: 0, oldestDue: null }
      lane.pending += 1
      const oldest = lane.oldestDue
      if (
        entry.nextAttemptAt <= now &&
        (oldest === null || entry.nextAttemptAt < oldest.nextAttemptAt)
      ) {
        lane.oldestDue = entry
      }
      lanes.set(key, lane)
    }
    const out: NcOutboxLaneBacklog[] = []
    for (const lane of lanes.values()) {
      const oldest = lane.oldestDue
      const ref = oldest ?? [...this.pending.values()].find(isLaneRow)
      if (ref === undefined) continue
      out.push({
        targetId: ref.targetId,
        ruleId: ref.ruleId,
        deviceId: ref.deviceId,
        pending: lane.pending,
        oldestDueAgeMs: oldest === null ? null : now - oldest.nextAttemptAt,
      })
    }
    return out
  }

  /** Due rows grouped into (target, rule) lanes, each oldest-first; lanes ordered by their oldest row. */
  private dueLanes(now: number): readonly (readonly NcOutboxEntry[])[] {
    const lanes = new Map<string, NcOutboxEntry[]>()
    for (const entry of this.pending.values()) {
      if (entry.nextAttemptAt > now || !isLaneRow(entry) || this.inFlight.has(entry.id)) continue
      if (this.textHold?.holds(entry) === true) continue
      const key = laneKey(entry)
      const lane = lanes.get(key)
      if (lane === undefined) lanes.set(key, [entry])
      else lane.push(entry)
    }
    const sorted = [...lanes.values()].map((lane) =>
      [...lane].sort((a, b) => a.createdAt - b.createdAt),
    )
    return sorted.sort((a, b) => (a[0]?.createdAt ?? 0) - (b[0]?.createdAt ?? 0))
  }

  private reportBacklog(now: number): void {
    const lanes = this.backlog()
    const live = new Set(lanes.map((lane) => `${lane.targetId}\u0000${lane.ruleId}`))
    for (const key of this.backlogWarnedAt.keys()) {
      if (!live.has(key)) this.backlogWarnedAt.delete(key)
    }
    for (const lane of lanes) {
      const age = lane.oldestDueAgeMs
      if (age === null || age < BACKLOG_WARN_AGE_MS) continue
      const key = `${lane.targetId}\u0000${lane.ruleId}`
      const last = this.backlogWarnedAt.get(key)
      if (last !== undefined && now - last < BACKLOG_WARN_EVERY_MS) continue
      this.backlogWarnedAt.set(key, now)
      this.logger.warn('outbox lane is backlogged — its oldest due delivery is waiting', {
        tags: { deviceId: lane.deviceId },
        meta: {
          ruleId: lane.ruleId,
          targetId: lane.targetId,
          pending: lane.pending,
          oldestDueAgeMs: age,
        },
      })
    }
  }

  /**
   * Walk a query newest-first until `limit` rows are taken. A tombstone takes no place, so a window
   * full of deleted rows still gives a full page, and neither does a row `mayRead` refuses. The
   * store's own cursor carries the walk, in pages of one size whatever `limit` is. `truncated`: the
   * limit stopped the walk before the store ran out.
   */
  private async walkRows(
    q: RecordPageQuery,
    limit: number,
    mayRead?: MayReadRow,
  ): Promise<CollectedRows<DurableLedgerBody>> {
    const rows: RecordRow<DurableLedgerBody>[] = []
    let cursor: string | undefined
    for (;;) {
      if (rows.length >= limit) return { rows, truncated: true }
      const page = await this.rows.query({
        ...q,
        limit: RECORD_QUERY_MAX,
        ...(cursor !== undefined ? { cursor } : {}),
      })
      for (const row of page.records) {
        // A row that parses as nothing else still counts toward the limit, as it always did (the
        // read's reach is what the store returned).
        if (row.data['status'] === NC_OUTBOX_TOMBSTONE_STATUS) continue
        const entryOf = (): NcOutboxEntry | null => rowToEntry(row.id, row.data)
        if (mayRead?.(storedOwnedRow(row.data), entryOf) === false) continue
        rows.push(row)
        if (rows.length >= limit) return { rows, truncated: true }
      }
      if (page.nextCursor === null) return { rows, truncated: false }
      cursor = page.nextCursor
    }
  }

  /** {@link walkRows}, as entries. */
  private async collectEntries(
    q: RecordPageQuery,
    limit: number,
    mayRead?: MayReadRow,
  ): Promise<{ readonly entries: NcOutboxEntry[]; readonly truncated: boolean }> {
    const { rows, truncated } = await this.walkRows(q, limit, mayRead)
    const entries = rows
      .map((row) => rowToEntry(row.id, row.data))
      .filter((entry): entry is NcOutboxEntry => entry !== null)
    return { entries, truncated }
  }

  /** Rows updated in the last `sinceMs` window — cooldown seeding at boot. */
  listRecentEntries(sinceMs: number): readonly NcOutboxEntry[] {
    return [...this.pending.values()].filter((e) => e.createdAt >= sinceMs)
  }

  /**
   * Recent rows straight from the store (incl. sent), NEWEST first — the boot's notified-set
   * hydration (D692 C9) and cooldown reseed. A read that FAILED is `null`, never an empty
   * list (D393): "the store could not answer" must not read as "nothing was sent". A read
   * that hits {@link NC_OUTBOX_RECENT_QUERY_LIMIT} says so (review T10 LOW-4): the oldest
   * rows were not read.
   */
  async tryQueryRecentPersisted(sinceMs: number): Promise<readonly NcOutboxEntry[] | null> {
    try {
      const { entries, truncated } = await this.collectEntries(
        { where: { createdAt: { gte: sinceMs } }, desc: true },
        NC_OUTBOX_RECENT_QUERY_LIMIT,
      )
      if (truncated) {
        this.logger.warn('outbox recent query hit its limit — older rows were not read', {
          meta: { limit: NC_OUTBOX_RECENT_QUERY_LIMIT, sinceMs },
        })
      }
      return entries
    } catch (err) {
      this.logger.debug('outbox recent query failed', { meta: { error: String(err) } })
      return null
    }
  }

  /**
   * Query persisted outbox rows as DELIVERY HISTORY — newest-first (by fire
   * time `createdAt`), bounded by `limit`. History is a read-only VIEW over
   * the outbox: the very rows the drain loop drives, in every lifecycle
   * state (pending / sent / dead). There is no second write path, so a
   * history row can never diverge from delivery state.
   *
   * Filters (`ruleId` / `deviceId` / `status` / `since`..`until`) are pushed
   * to the store; the in-memory `pending` map is deliberately NOT consulted
   * (terminal sent / dead rows live only in the store). A store
   * error is logged and rethrown: an empty page would read as "no history".
   *
   * `mayRead`: the rows this reader may be told of. The others are walked past, so the page is what
   * it would be without them.
   */
  async queryHistory(
    query: NcHistoryQuery,
    mayRead?: MayReadRow,
  ): Promise<readonly NcOutboxEntry[]> {
    // Every combination of the three filters has its own index ending in
    // `createdAt` (`nc-durable-record-kinds.ts`), so the fire time is always
    // the range AND the order: each answer is newest-first by construction. A
    // filter that names several values is asked once per combination (the store
    // cannot page an IN in index order) and the answers are merged newest-first.
    try {
      const combos = historyCombinations(query)
      if (combos.length > HISTORY_QUERY_MAX_COMBINATIONS) {
        throw new Error(
          `history query: ${combos.length} filter combinations (at most ${HISTORY_QUERY_MAX_COMBINATIONS})`,
        )
      }
      const merged: NcOutboxEntry[] = []
      for (const combo of combos) {
        const { entries } = await this.collectEntries(
          {
            where: {
              ...combo,
              createdAt: {
                gte: query.since ?? RANGE_FLOOR,
                ...(query.until !== undefined ? { lte: query.until } : {}),
              },
            },
            desc: true,
          },
          query.limit,
          mayRead,
        )
        merged.push(...entries)
      }
      if (combos.length === 1) return merged
      merged.sort((a, b) =>
        a.createdAt !== b.createdAt
          ? b.createdAt - a.createdAt
          : a.id < b.id
            ? 1
            : a.id > b.id
              ? -1
              : 0,
      )
      return merged.slice(0, query.limit)
    } catch (err) {
      this.logger.warn('outbox history query failed', { meta: { error: String(err) } })
      throw err
    }
  }

  /**
   * Every delivery row of ONE camera about one of `trackIds`, newest first, in every lifecycle
   * state. Served by the `deviceId` + fire-time index and filtered on the row's `trackId`. A store
   * error is logged and rethrown (an empty list would read as "never notified"); a scan that hits
   * {@link NC_OUTBOX_RECENT_QUERY_LIMIT} says so. A row `mayRead` refuses counts for neither the
   * ceiling nor the reach.
   */
  async queryTrackHistory(
    deviceId: number,
    trackIds: readonly string[],
    mayRead?: MayReadRow,
  ): Promise<TrackHistoryRead> {
    const wanted = new Set(trackIds)
    try {
      const { entries: scanned, truncated } = await this.collectEntries(
        { where: { deviceId, createdAt: { gte: RANGE_FLOOR } }, desc: true },
        NC_OUTBOX_RECENT_QUERY_LIMIT,
        mayRead,
      )
      if (truncated) {
        this.logger.warn('track history scan hit its limit — older rows were not read', {
          tags: { deviceId },
          meta: { limit: NC_OUTBOX_RECENT_QUERY_LIMIT },
        })
      }
      const entries: NcOutboxEntry[] = []
      let oldestScanned: number | null = null
      for (const entry of scanned) {
        if (oldestScanned === null || entry.createdAt < oldestScanned)
          oldestScanned = entry.createdAt
        if (entry.trackId !== undefined && wanted.has(entry.trackId)) entries.push(entry)
      }
      return { entries, truncated, oldestScanned }
    } catch (err) {
      this.logger.warn('outbox track history query failed', {
        tags: { deviceId },
        meta: { error: String(err) },
      })
      throw err
    }
  }

  /**
   * Can a notification about this track still be answered? True while a
   * row for `(deviceId, trackId)` is pending delivery, or was SENT less than
   * `ttlMs` ago — the window an answer on the review bar may still arrive in.
   * Read from the durable rows (never from an event), so it answers the same after a respawn.
   *
   * A read that FAILED answers `true`: the caller uses this to decide whether
   * to DESTROY a track, and a store that could not answer must not read as
   * "nothing was sent" (D49, D393). The failure is logged here.
   */
  async holdsDeliveredNotification(
    deviceId: number,
    trackId: string,
    ttlMs: number,
  ): Promise<boolean> {
    for (const entry of this.pending.values()) {
      if (entry.deviceId === deviceId && entry.trackId === trackId) return true
    }
    const nowMs = this.now()
    try {
      // A row is stamped `updatedAt` when it is sent, at most a retry budget
      // after its fire time `createdAt` (the indexed range): twice the TTL of
      // slack on the range loses no row whose hold is still open.
      const { rows } = await collectRecordPages(
        this.rows,
        {
          where: {
            status: 'sent',
            deviceId,
            createdAt: { gte: nowMs - 2 * ttlMs },
          },
          desc: true,
        },
        NC_OUTBOX_RECENT_QUERY_LIMIT,
      )
      for (const row of rows) {
        const entry = rowToEntry(row.id, row.data)
        if (entry === null || entry.trackId !== trackId) continue
        if (entry.updatedAt + ttlMs > nowMs) return true
      }
      return false
    } catch (err) {
      this.logger.warn('delivery hold read failed — the track is treated as held', {
        tags: { deviceId },
        meta: { deviceId, trackId, error: String(err) },
      })
      return true
    }
  }

  /**
   * The rows `getRuleLastRuns` reduces: fire time inside `[sinceMs, ∞)`,
   * newest-first on the `created` index, read page by page (a records page
   * carries the whole row; there is no column projection), at most
   * `limit` rows. `sinceMs: null` = no lower bound (the operator keeps the
   * outbox forever); `limit` still bounds the read. A deleted delivery and a row `mayRead` refuses
   * are walked past: they count for neither the bound nor the reach.
   *
   * Unlike {@link queryHistory} this THROWS on a store error: its caller
   * answers "which rules did not run", and an empty page from a failed read
   * would answer "none of them did" (D393).
   */
  async queryLastRunRows(
    sinceMs: number | null,
    limit: number,
    mayRead?: MayReadRow,
  ): Promise<NcLastRunRead> {
    const { rows, truncated } = await this.walkRows(
      { where: { createdAt: { gte: sinceMs ?? RANGE_FLOOR } }, desc: true },
      limit,
      mayRead,
    )
    const out: NcLastRunRow[] = []
    let malformed = 0
    // Malformed rows included: the read's reach is what the store returned, not what survived the
    // guard.
    let oldestReadAt: number | null = null
    for (const row of rows) {
      const at = Number(row.data['createdAt'])
      if (Number.isFinite(at) && (oldestReadAt === null || at < oldestReadAt)) oldestReadAt = at
      // A row another rule replaced ended `sent` but nothing reached the person (planning#1481):
      // it is no run, so a rule whose only rows were replaced is absent, never "sent".
      if (isReplacedPayload(row.data['payload'])) continue
      const parsed = lastRunRow(row.data)
      if (parsed === null) malformed += 1
      else out.push(parsed)
    }
    if (malformed > 0) {
      this.logger.warn('last-run read skipped malformed outbox rows', {
        meta: { malformed, read: rows.length },
      })
    }
    return { rows: out, truncated, oldestReadAt }
  }

  /** The `onSent` hook: its failure never reaches the delivery. */
  private async notifySent(entry: NcOutboxEntry): Promise<void> {
    if (this.onSent === undefined) return
    try {
      await this.onSent(entry)
    } catch (err) {
      this.logger.warn('outbox: the sent hook failed', {
        tags: { deviceId: entry.deviceId },
        meta: { id: entry.id, error: String(err) },
      })
    }
  }

  // ── Watermark ─────────────────────────────────────────────────────

  async getWatermark(): Promise<number | null> {
    try {
      const row = await this.meta.get(NC_WATERMARK_KEY)
      const value = row?.data['value']
      if (!isStoredRow(value)) return null
      const ts = value['ts']
      return typeof ts === 'number' && Number.isFinite(ts) ? ts : null
    } catch {
      return null
    }
  }

  async setWatermark(ts: number): Promise<void> {
    try {
      await this.meta.put({ id: NC_WATERMARK_KEY, data: { value: { ts } } })
    } catch (err) {
      this.logger.debug('outbox watermark write failed', { meta: { error: String(err) } })
    }
  }

  /**
   * Drop still-PENDING rows a combined delivery has replaced.
   *
   * The alarm's own row carries the alarm's words AND the triggering rule's
   * pictures, so the rule's own row would be a second push about one incident.
   * Three properties, each of which is why this is not just a delete:
   *
   *  - **Only `pending` rows.** A row already `sent` is a notification the
   *    operator has in their hand; there is nothing to withdraw, and rewriting
   *    it would make history disagree with what was delivered. The caller logs
   *    that case — with an entry delay running, it is the NORMAL one.
   *  - **Only the named targets.** The alarm rule and the detection rule may
   *    address different people. Somebody the alarm never reached must still
   *    get the detection notification they were going to get.
   *  - **The dedup id stays known.** A boot reconcile replaying the same record
   *    must not resurrect the row this replaced.
   *
   * Returns how many rows it dropped. Never throws — a failed supersede costs
   * a duplicate notification, and it must never cost the alarm.
   */
  async supersede(input: NcOutboxSupersedeInput): Promise<number> {
    const wanted = new Set(input.targetIds)
    // The RECORD, not its id alone (D694): a rowid reused by another camera's
    // record must not lose that record's pending notification to this alarm.
    const victims = [...this.pending.values()].filter(
      (e) =>
        e.ruleId === input.ruleId &&
        wanted.has(e.targetId) &&
        hasRecordTimestamp(e.payload) &&
        isSameOutboxRecord(outboxRecordIdentity(e), input),
    )
    let dropped = 0
    for (const entry of victims) {
      try {
        await this.rows.delete(entry.id)
        this.pending.delete(entry.id)
        dropped += 1
      } catch (err) {
        this.logger.warn('outbox supersede failed — the row will deliver on its own', {
          tags: { deviceId: entry.deviceId },
          meta: { id: entry.id, ruleId: entry.ruleId, error: String(err) },
        })
      }
    }
    return dropped
  }

  /** Drop terminal rows older than `cutoffMs` (retention hygiene). */
  async pruneBefore(cutoffMs: number): Promise<number> {
    let pruned = 0
    try {
      const { rows } = await collectRecordPages(
        this.rows,
        { where: { createdAt: { gte: RANGE_FLOOR, lte: cutoffMs } } },
        5_000,
      )
      for (const row of rows) {
        const status = row.data['status']
        if (status !== 'sent' && status !== 'dead' && status !== NC_OUTBOX_TOMBSTONE_STATUS) {
          continue
        }
        await this.rows.delete(row.id)
        this.knownIds.delete(row.id)
        this.failedEnqueueIds.delete(row.id)
        this.deleting.delete(row.id)
        pruned += 1
      }
    } catch (err) {
      this.logger.debug('outbox prune failed', { meta: { error: String(err) } })
    }
    return pruned
  }

  // ── internals ───────────────────────────────────────────────────────

  private backoffMs(attempts: number): number {
    return Math.min(this.backoffBaseMs * 2 ** Math.max(0, attempts - 1), this.backoffCapMs)
  }

  /**
   * `deliver`, watched by two timers. At the deadline a warn is logged and the attempt goes on:
   * the row keeps its in-flight slot until the deliver really settles (a late success is
   * recorded, a late failure retries normally). Only the abandon ceiling gives up on it: the
   * attempt then counts as failed and the deliver's own late settle is dropped.
   */
  private deliverWithin(entry: NcOutboxEntry): Promise<NcDeliverResult> {
    return new Promise<NcDeliverResult>((resolve) => {
      const meta = { id: entry.id, ruleId: entry.ruleId, targetId: entry.targetId }
      const deadlineTimer = setTimeout(() => {
        this.logger.warn('outbox delivery is slow — still in flight, its slot stays taken', {
          tags: { deviceId: entry.deviceId },
          meta: { ...meta, deadlineMs: this.deliveryDeadlineMs },
        })
      }, this.deliveryDeadlineMs)
      const abandonTimer = setTimeout(() => {
        this.logger.warn('outbox delivery abandoned — the attempt counts as failed', {
          tags: { deviceId: entry.deviceId },
          meta: { ...meta, abandonMs: this.deliveryAbandonMs },
        })
        resolve({
          ok: false,
          error: `delivery did not settle within ${this.deliveryAbandonMs} ms`,
          permanent: false,
        })
      }, this.deliveryAbandonMs)
      const settle = (result: NcDeliverResult): void => {
        clearTimeout(deadlineTimer)
        clearTimeout(abandonTimer)
        resolve(result)
      }
      Promise.resolve()
        .then(() => this.deliver(entry))
        .then(settle, (err: unknown) => {
          settle({ ok: false, error: String(err), permanent: false })
        })
    })
  }

  /**
   * planning#1481: judge a covered row before its first send. Returns true when the row was
   * settled here (replaced) or put back to wait; false = go on and deliver.
   *
   * The judgement reads the winners' own rows. A read that fails sends (D49).
   */
  private mayBeCovered(entry: NcOutboxEntry): boolean {
    return (entry.payload.replacers?.length ?? 0) > 0 && entry.attempts === 0
  }

  private async settleCovered(entry: NcOutboxEntry): Promise<boolean> {
    const winners = entry.payload.replacers
    if (winners === undefined || winners.length === 0 || entry.attempts > 0) return false
    const now = this.now()
    let verdict: NcCoverVerdict
    try {
      const fires = entry.payload.coverFires ?? [{ at: entry.createdAt, deviceId: entry.deviceId }]
      const rows = await this.coverCandidates(entry, winners, fires)
      verdict = judgeCoverAll({
        winners,
        fires,
        holdEndsAt: Math.max(...fires.map((f) => f.at)) + coverHoldMs(winners),
        now,
        rows,
      })
    } catch (err) {
      this.logger.warn('outbox cover check failed — the notification is sent', {
        tags: { deviceId: entry.deviceId },
        meta: { id: entry.id, ruleId: entry.ruleId, targetId: entry.targetId, error: String(err) },
      })
      return false
    }
    if (verdict.kind === 'send') return false
    if (verdict.kind === 'wait') {
      await this.holdBack(entry, verdict.until, now)
      return true
    }
    await this.endReplaced(entry, {
      ruleId: verdict.by.ruleId,
      ruleName: verdict.by.ruleName,
      winnerRowId: verdict.winnerRowId,
      at: now,
      ...(verdict.by.gateOwner === undefined ? {} : { gateOwner: verdict.by.gateOwner }),
    })
    this.logger.info('notification replaced by another rule', {
      tags: { deviceId: entry.deviceId },
      meta: {
        id: entry.id,
        ruleId: entry.ruleId,
        rule: entry.payload.ruleName,
        replacedByRuleId: verdict.by.ruleId,
        replacedByRule: verdict.by.ruleName,
        targetId: entry.targetId,
        winnerRowId: verdict.winnerRowId,
      },
    })
    return true
  }

  /** Put a row back to be judged again at `until`. */
  private async holdBack(entry: NcOutboxEntry, until: number, now: number): Promise<void> {
    const waiting: NcOutboxEntry = { ...entry, nextAttemptAt: until, updatedAt: now }
    this.pending.set(entry.id, waiting)
    await this.mutate(waiting)
  }

  /** The row ends `sent` with nothing leaving: another row told this recipient. */
  private async endReplaced(
    entry: NcOutboxEntry,
    replacedBy: NonNullable<NcOutboxPayload['replacedBy']>,
  ): Promise<void> {
    const replaced: NcOutboxEntry = {
      ...entry,
      status: 'sent',
      updatedAt: replacedBy.at,
      payload: { ...entry.payload, replacedBy },
    }
    this.pending.delete(entry.id)
    this.retryLoggedAt.delete(entry.id)
    await this.mutate(replaced)
    await this.resolveFolded(entry.id, { kind: 'replaced', by: replacedBy })
  }

  /** planning#1773: the question of a row's first send, `null` = send without asking. */
  private reachabilityOf(entry: NcOutboxEntry): NcReachabilityQuestion | null {
    if (this.reachability === null || entry.attempts > 0) return null
    return reachabilityQuestion(entry, this.reachability)
  }

  /**
   * planning#1773: was this recipient already told that the device is not
   * reachable? Returns true when the row was settled or put back to wait. A
   * read that fails sends: two notices are better than none.
   */
  private async settleAlreadyTold(
    entry: NcOutboxEntry,
    question: NcReachabilityQuestion,
  ): Promise<boolean> {
    const now = this.now()
    let verdict: NcReachabilityVerdict
    try {
      verdict = judgeReachability({
        question,
        entry,
        candidates: await this.tellingCandidates(entry, question),
        now,
      })
    } catch (err) {
      this.logger.warn('outbox history unreadable — the notification is sent', {
        tags: { deviceId: entry.deviceId },
        meta: { id: entry.id, ruleId: entry.ruleId, targetId: entry.targetId, error: String(err) },
      })
      return false
    }
    if (verdict.kind === 'send') return false
    if (verdict.kind === 'wait') {
      await this.holdBack(entry, verdict.until, now)
      return true
    }
    const { by } = verdict
    await this.endReplaced(entry, {
      ruleId: by.ruleId,
      ruleName: by.payload.ruleName,
      winnerRowId: by.id,
      at: now,
      ...(by.payload.gateOwner === undefined ? {} : { gateOwner: by.payload.gateOwner }),
    })
    this.logger.info(
      'notification left out — this recipient was already told the device is not reachable',
      {
        tags: { deviceId: entry.deviceId },
        meta: {
          id: entry.id,
          ruleId: entry.ruleId,
          kind: entry.payload.subject.systemEvent?.kind,
          targetId: entry.targetId,
          toldByRowId: by.id,
          toldByKind: by.payload.subject.systemEvent?.kind,
        },
      },
    )
    return true
  }

  /** This device's rows for the same recipient since the question's boundary. */
  private async tellingCandidates(
    entry: NcOutboxEntry,
    question: NcReachabilityQuestion,
  ): Promise<readonly NcTellingCandidate[]> {
    // Memory before the store, as in {@link coverCandidates}.
    const unsettled = new Set(this.pending.keys())
    const { entries } = await this.collectEntries(
      { where: { deviceId: entry.deviceId, createdAt: { gte: question.since } }, desc: true },
      NC_COVER_QUERY_LIMIT,
    )
    return entries
      .filter((row) => row.targetId === entry.targetId)
      .map((row) => {
        const deliveredAt = this.deliveredLedger.get(row.id) ?? row.payload.deliveredAt
        return {
          row,
          ...(deliveredAt !== undefined ? { deliveredAt } : {}),
          unsettled: unsettled.has(row.id) && deliveredAt === undefined,
        }
      })
  }

  /** The winner rules' rows for the same camera and recipient, inside the widest window. */
  private async coverCandidates(
    entry: NcOutboxEntry,
    winners: readonly NcCoverWinner[],
    fires: readonly NcCoverFire[],
  ): Promise<readonly NcCoverCandidate[]> {
    const devices = [...new Set(fires.map((f) => f.deviceId))]
    const earliest = Math.min(...fires.map((f) => f.at))
    const latest = Math.max(...fires.map((f) => f.at))
    // Read memory BEFORE the store: a row settling while the query runs is then seen as unsettled
    // (one more look), never as a durable row that does not yet say it was delivered.
    const unsettled = new Set(this.pending.keys())
    const candidates = new Map<string, NcCoverCandidate>()
    for (const w of winners)
      for (const deviceId of devices) {
        const { entries } = await this.collectEntries(
          {
            where: {
              ruleId: w.ruleId,
              deviceId,
              createdAt: {
                gte: earliest - w.silenceMs,
                lte: latest + w.waitMs,
              },
            },
            desc: true,
          },
          NC_COVER_QUERY_LIMIT,
        )
        for (const row of entries) {
          if (row.targetId !== entry.targetId) continue
          const deliveredAt = this.deliveredLedger.get(row.id) ?? row.payload.deliveredAt
          candidates.set(row.id, {
            id: row.id,
            ruleId: row.ruleId,
            createdAt: row.createdAt,
            deviceId: row.deviceId,
            ...(deliveredAt !== undefined ? { deliveredAt } : {}),
            unsettled: unsettled.has(row.id) && deliveredAt === undefined,
          })
        }
      }
    return [...candidates.values()]
  }

  /** A real send, remembered synchronously: the row's own write lands a moment later. */
  private noteDelivered(id: string, at: number): void {
    this.deliveredLedger.set(id, at)
    for (const [key, when] of this.deliveredLedger) {
      if (at - when > NC_COVER_LEDGER_TTL_MS) this.deliveredLedger.delete(key)
    }
  }

  private async attempt(entry: NcOutboxEntry): Promise<void> {
    if (await this.ruleGone(entry)) {
      await this.endEarly(entry, RULE_DELETED_REASON)
      this.logger.warn('outbox entry cancelled — its rule was deleted', {
        tags: { deviceId: entry.deviceId },
        meta: {
          id: entry.id,
          ruleId: entry.ruleId,
          targetId: entry.targetId,
          attempts: entry.attempts,
          reason: RULE_DELETED_REASON,
          ...toldMeta(entry),
        },
      })
      return
    }
    // A row nobody can cover skips the judge without a microtask hop: the drain's start order
    // is pinned tick by tick.
    if (this.mayBeCovered(entry) && (await this.settleCovered(entry))) return
    const told = this.reachabilityOf(entry)
    if (told !== null && (await this.settleAlreadyTold(entry, told))) return
    const raise = raiseOf(entry)
    if (raise !== undefined) {
      if (this.now() > raise.notAfter) {
        await this.endRaisedLate(entry, entry.attempts, entry.payload.memberRetry)
        return
      }
      if (await this.isRaiseSourceGone(entry)) {
        await this.endRaised(entry, entry.attempts, RAISE_SOURCE_UNAVAILABLE)
        return
      }
    }
    let result: NcDeliverResult
    try {
      result = await this.deliverWithin(entry)
    } catch (err) {
      result = { ok: false, error: String(err), permanent: false }
    }
    // A row discarded (or otherwise settled) while its delivery was in flight stays as it is:
    // a late result must not write it back to `pending`/`sent`.
    if (!this.pending.has(entry.id) || this.deleting.has(entry.id)) {
      this.logger.info('outbox: a delivery finished after its row was settled elsewhere', {
        tags: { deviceId: entry.deviceId },
        meta: { id: entry.id, ruleId: entry.ruleId, targetId: entry.targetId, ok: result.ok },
      })
      return
    }
    const now = this.now()
    if (!result.ok && this.cancelledInFlight.delete(entry.id)) {
      // Its addon cancelled it while this send ran, and the send did not leave: it ends here.
      await this.endRaised(entry, entry.attempts + 1, RAISE_CANCELLED)
      return
    }
    this.cancelledInFlight.delete(entry.id)
    // Retries run out with part of the group reached: the row is sent (what failed stays in its
    // lastError), never dead because of one member.
    let lastRound: NcToldRound | undefined
    const late = result.ok ? undefined : result.late
    if (
      !result.ok &&
      result.retry?.reached === true &&
      !result.permanent &&
      entry.attempts + 1 >= this.maxAttempts
    ) {
      lastRound = result.told
      result = {
        ok: true,
        ...(late !== undefined ? { late } : {}),
        unreached: result.error,
        ...(result.audience !== undefined ? { audience: result.audience } : {}),
        ...(result.retry?.stopped !== undefined ? { stoppedMembers: result.retry.stopped } : {}),
      }
      this.logger.warn('outbox entry sent with group members unreached', {
        tags: { deviceId: entry.deviceId },
        meta: {
          id: entry.id,
          ruleId: entry.ruleId,
          targetId: entry.targetId,
          unreached: result.unreached,
        },
      })
    }
    if (result.ok) {
      // Whom the last attempt reached is on the row like those of the rounds before it.
      const before = toldPayload(entry.payload, lastRound)
      const payloadPatch = {
        ...(result.delivered === true ? { deliveredAt: now } : {}),
        // The gate's verdict lands on the row it decided about — including when it SUPPRESSED, which
        // is still `ok` (benign, like a snooze): the row then says it finished by not being sent.
        // The files are the ones THIS row's sends indexed, those of an earlier round included.
        ...recordedSend(before, result),
        ...(result.stoppedByRecipient === true ? { stoppedByRecipient: true as const } : {}),
        ...(result.stoppedMembers !== undefined ? { stoppedMembers: result.stoppedMembers } : {}),
        ...(result.audience !== undefined ? { audience: result.audience } : {}),
        ...(result.suppressed !== undefined && raise !== undefined
          ? { suppressed: result.suppressed }
          : {}),
      }
      const unreached = joinReasons(entry.payload.memberRetry?.unreached, result.unreached)
      const sent = this.heldLate.into({
        ...entry,
        status: 'sent',
        updatedAt: now,
        ...(unreached !== undefined ? { lastError: unreached } : {}),
        payload: { ...settledPayload(before, result), ...payloadPatch },
      })
      if (result.delivered === true) this.noteDelivered(entry.id, now)
      this.pending.delete(entry.id)
      this.retryLoggedAt.delete(entry.id)
      await this.mutate(sent)
      this.heldLate.forget(entry.id)
      await this.notifySent(sent)
      await this.resolveFolded(entry.id, sentState(sent))
      if (result.late !== undefined) void this.fileLate(entry, result.late)
      return
    }
    if (result.continues === true && result.retry !== undefined) {
      const rest: NcOutboxEntry = {
        ...entry,
        updatedAt: now,
        payload: {
          ...toldPayload(entry.payload, result.told),
          ...(result.audience !== undefined ? { audience: result.audience } : {}),
          memberRetry: result.retry,
        },
      }
      this.pending.set(entry.id, rest)
      await this.mutate(rest)
      if (result.told !== undefined) await this.notifySent(rest)
      // The row may have been deleted or cancelled while it was written.
      if (this.pending.get(entry.id) === rest && !this.deleting.has(entry.id)) {
        await this.attempt(rest)
      }
      if (result.late !== undefined) void this.fileLate(rest, result.late)
      return
    }
    const attempts = entry.attempts + 1
    const exhausted = attempts >= this.maxAttempts
    const memberRetry = result.retry !== undefined && result.retry.members.length > 0
    if (
      result.audienceRefused === 'barred' ||
      (result.audienceRefused !== undefined && exhausted)
    ) {
      await this.eraseRefused(entry, attempts, result.error)
      return
    }
    // A question that went unanswered sent nothing: asking again repeats no delivery.
    const sentOnce =
      !memberRetry && result.audienceRefused === undefined && this.targetSentOnce(entry.targetId)
    const judged = result.audience !== undefined ? { audience: result.audience } : {}
    if (result.permanent || exhausted || sentOnce) {
      // A sent-once target is never retried, so the failed or timed-out attempt ends the row here
      // and says why (the outcome of a timed-out send is unknown).
      const error =
        sentOnce && !result.permanent ? `${NOT_RETRIED_SENT_ONCE}: ${result.error}` : result.error
      await this.endEarly(
        { ...entry, attempts, payload: { ...entry.payload, ...judged } },
        joinReasons(entry.payload.memberRetry?.unreached, error) ?? error,
      )
      this.logger.warn(
        sentOnce ? 'outbox entry not retried — sent-once target' : 'outbox entry dead-lettered',
        {
          tags: { deviceId: entry.deviceId },
          meta: {
            id: entry.id,
            ruleId: entry.ruleId,
            targetId: entry.targetId,
            attempts,
            permanent: result.permanent,
            error,
            ...toldMeta(entry),
          },
        },
      )
      if (late !== undefined) void this.fileLate(entry, late)
      return
    }
    const nextAttemptAt = now + this.backoffMs(attempts)
    if (raise !== undefined && nextAttemptAt > raise.notAfter) {
      // The next try would leave after the addon's own deadline: the row ends now, not then.
      await this.endRaisedLate(entry, attempts, result.retry, result.error)
      return
    }
    const retry: NcOutboxEntry = {
      ...entry,
      attempts,
      nextAttemptAt,
      updatedAt: now,
      lastError: result.error,
      payload: {
        ...toldPayload(entry.payload, result.told),
        ...judged,
        ...(result.retry !== undefined && memberRetry ? { memberRetry: result.retry } : {}),
      },
    }
    this.pending.set(entry.id, retry)
    await this.mutate(retry)
    this.logRetry(retry)
    if (late !== undefined) void this.fileLate(retry, late)
  }

  /**
   * End a row that will not be sent (again): `dead`, or `sent` when part of its group was told
   * already, which then keeps its entry in their history.
   */
  private async endEarly(entry: NcOutboxEntry, reason: string): Promise<void> {
    const early = endedEarly(entry, this.now(), reason)
    const ended = this.heldLate.into(early)
    this.pending.delete(entry.id)
    this.retryLoggedAt.delete(entry.id)
    await this.mutate(ended)
    this.heldLate.forget(entry.id)
    // Its history was written while it waited: it is told what left the row.
    if (ended !== early) await this.notifySent(ended)
    await this.resolveFolded(
      entry.id,
      ended.status === 'sent' ? sentState(ended) : { kind: 'dead', error: reason },
    )
  }

  /**
   * The files that were not ready when the row was sent join it, and the inbox is told again. The
   * row is read anew: one deleted meanwhile stays deleted. A row still waiting gets them when it
   * ends.
   */
  private async fileLate(entry: NcOutboxEntry, late: Promise<NcLateFiles>): Promise<void> {
    try {
      const files = await late
      if (files.artifactIds.length === 0 && files.notMade === undefined) return
      if (this.pending.has(entry.id)) {
        this.heldLate.hold(entry.id, files)
        return
      }
      const row = await this.readRow(entry.id)
      if (row === null || row.status !== 'sent' || this.deleting.has(entry.id)) {
        this.logger.info('outbox: the row of a file made late is gone', {
          tags: { deviceId: entry.deviceId },
          meta: { id: entry.id, ruleId: entry.ruleId, artifactIds: files.artifactIds },
        })
        return
      }
      const payload = withLateFiles(row.payload, files)
      // The row names the file since it was sent, under the id the file now has.
      if (payload === null) return
      const filed: NcOutboxEntry = { ...row, updatedAt: this.now(), payload }
      await this.mutate(filed)
      await this.notifySent(filed)
    } catch (err) {
      this.logger.warn('outbox: a file made late could not be added to its row', {
        tags: { deviceId: entry.deviceId },
        meta: { id: entry.id, ruleId: entry.ruleId, error: String(err) },
      })
    }
  }

  /**
   * A retry says so (D391): first retry of a row, then at most once per
   * {@link RETRY_LOG_EVERY_MS}. A relay answering 500 to every push otherwise retried eight
   * times per row with nothing but `getHistory` to show it.
   */
  private logRetry(row: NcOutboxEntry): void {
    const now = this.now()
    const last = this.retryLoggedAt.get(row.id)
    if (last !== undefined && now - last < RETRY_LOG_EVERY_MS) return
    if (this.retryLoggedAt.size >= RETRY_LOG_MAX_ENTRIES) {
      for (const id of this.retryLoggedAt.keys()) {
        if (!this.pending.has(id)) this.retryLoggedAt.delete(id)
      }
    }
    this.retryLoggedAt.set(row.id, now)
    this.logger.warn('outbox delivery failed — will retry', {
      tags: { deviceId: row.deviceId },
      meta: {
        id: row.id,
        ruleId: row.ruleId,
        targetId: row.targetId,
        attempts: row.attempts,
        nextAttemptAt: row.nextAttemptAt,
        error: row.lastError,
      },
    })
  }

  /**
   * Cold-horizon dedup: is this intent already a row in the store?
   *
   * Today's id first. Then, for a rowid record, the pre-D694 spelling — which
   * is accepted ONLY when the row found speaks for the SAME record (camera and
   * record timestamp too). A legacy row of a different record that reused the
   * rowid is exactly the collision D694 removes, and must not swallow this one.
   */
  private async alreadyStored(id: string, input: NcOutboxEnqueueInput): Promise<boolean> {
    if (await this.rowExists(id)) return true
    const legacy = legacyOutboxEntryId(input)
    if (legacy === null) return false
    const row = await this.readRow(legacy)
    if (row === null) return false
    if (!hasRecordTimestamp(row.payload)) {
      // A legacy row with no frozen record timestamp cannot be told apart from
      // another record on the reused id, so it dedups nothing (duplicate over
      // lost, as for a failed read).
      this.logger.warn('outbox: a pre-D694 row carries no record timestamp — not used for dedup', {
        tags: { deviceId: row.deviceId },
        meta: { id, legacyId: legacy, ruleId: input.ruleId },
      })
      return false
    }
    if (isSameOutboxRecord(outboxRecordIdentity(row), outboxRecordIdentity(input))) return true
    this.logger.info(
      'outbox: a pre-D694 row shares this rowid but is a different record — not a duplicate',
      {
        tags: { deviceId: input.deviceId },
        meta: { id, legacyId: legacy, legacyDeviceId: row.deviceId, ruleId: input.ruleId },
      },
    )
    return false
  }

  /**
   * The id a stored pre-D694 row would have today, or `null`.
   *
   * Guarded per row: a stored payload is validated only as an object
   * (`rowToEntry`), and a row with no `subject.timestamp` would otherwise throw
   * inside {@link load} and leave the WHOLE dedup horizon cold. Such a row is
   * still loaded under its stored id; it just gets no translated twin.
   */
  private translateLegacy(storedId: string, entry: NcOutboxEntry): string | null {
    if (legacyOutboxEntryId(entry) !== storedId) return null
    if (!hasRecordTimestamp(entry.payload)) {
      this.logger.warn(
        'outbox: a pre-D694 row carries no record timestamp — loaded without translation',
        {
          tags: { deviceId: entry.deviceId },
          meta: { id: storedId, ruleId: entry.ruleId },
        },
      )
      return null
    }
    return translatedLegacyEntryId(storedId, entry)
  }

  /** One stored row by id, told apart from a READ that failed: absent is an answer, unknown is not. */
  private async lookupRow(id: string): Promise<NcRowLookup> {
    try {
      const row = await this.rows.get(id)
      if (row === null) return { kind: 'absent' }
      const entry = rowToEntry(id, row.data)
      return entry === null ? { kind: 'absent' } : { kind: 'found', entry }
    } catch (err) {
      return { kind: 'unknown', error: String(err) }
    }
  }

  /** One stored row by id, or `null` (absent, unreadable, or a failed read). */
  private async readRow(id: string): Promise<NcOutboxEntry | null> {
    try {
      const row = await this.rows.get(id)
      return row === null ? null : rowToEntry(id, row.data)
    } catch (err) {
      this.logger.debug('outbox cold-horizon dedup read failed', {
        meta: { id, error: String(err) },
      })
      return null
    }
  }

  /**
   * Does a row already exist under this dedup id?
   *
   * Asked ONLY while {@link horizonLoaded} is false. {@link persist} writes
   * with `set` — an UPSERT keyed by the dedup id — so an enqueue that ran
   * before the horizon landed would rewrite a row that had already been
   * DELIVERED back to `pending`, and the drain would send it again. That is
   * the D-3 `maxPerTrack: 1` guarantee, and it cannot be allowed to depend on
   * whether a 743-row query had finished.
   *
   * A read that FAILS answers `false`, i.e. the intent is enqueued. Duplicate
   * over lost: a duplicate notification is an annoyance the operator can see,
   * and a dropped one is a notification nobody ever knows was owed.
   */
  private async rowExists(id: string): Promise<boolean> {
    try {
      return (await this.rows.get(id)) !== null
    } catch (err) {
      this.logger.debug('outbox cold-horizon dedup read failed', {
        meta: { id, error: String(err) },
      })
      return false
    }
  }

  private async persist(entry: NcOutboxEntry): Promise<void> {
    await this.rows.put(outboxPut(entry))
  }

  private async mutate(entry: NcOutboxEntry): Promise<void> {
    try {
      await this.rows.put(outboxPut(entry))
      // The delivery was deleted while this write was in flight: the tombstone wins.
      const tombstone = this.deleting.get(entry.id)
      if (tombstone !== undefined) await this.rows.put(tombstone)
    } catch (err) {
      this.logger.debug('outbox row update failed', {
        meta: { id: entry.id, error: String(err) },
      })
    }
  }
}

/**
 * A group summary inherits the cover of the rows it folds (planning#1481): the winners EVERY
 * member names, each member's fire time, and the wait that runs from the latest fire. A member
 * no winner can cover makes the summary uncovered, so the group is sent.
 */
function coveredSummary(
  input: NcOutboxEnqueueInput,
  held: readonly NcOutboxEntry[],
  now: number,
): NcOutboxEnqueueInput {
  // The summary's own row never names winners (its camera is the system's): only its members do.
  const { replacers: _own, ...payload } = input.payload
  const { holdMs: _ownHold, ...plain } = input
  const winners = held.length === 0 ? [] : commonWinners(held.map((m) => m.payload.replacers))
  if (winners.length === 0) return { ...plain, payload }
  const fires = held.map((m) => ({ at: m.createdAt, deviceId: m.deviceId }))
  const holdEnds = Math.max(...fires.map((f) => f.at)) + coverHoldMs(winners)
  return {
    ...plain,
    holdMs: Math.max(0, holdEnds - now),
    payload: { ...payload, replacers: winners, coverFires: fires },
  }
}

function pendingFrom(input: NcOutboxEnqueueInput, now: number): NcOutboxEntry {
  return {
    id: outboxEntryId(input),
    ruleId: input.ruleId,
    targetId: input.targetId,
    deviceId: input.deviceId,
    recordKind: input.recordKind,
    recordId: input.recordId,
    ...(input.trackId !== undefined ? { trackId: input.trackId } : {}),
    status: 'pending',
    attempts: 0,
    nextAttemptAt: now + (input.holdMs ?? 0),
    createdAt: now,
    updatedAt: now,
    payload: input.payload,
  }
}

/**
 * The words a folded row would have been sent with. History reads the frozen
 * title and body, so a member without them is a blank line.
 */
export interface NcRenderedMemberText {
  readonly title: string
  readonly body: string
}

/**
 * A held row folded into a summary. It stays `pending` (and out of the drain) until the
 * summary resolves: it reads `sent` only when the summary was delivered.
 */
function foldedInto(
  entry: NcOutboxEntry,
  summaryIds: readonly [string, ...string[]],
  now: number,
  rendered?: NcRenderedMemberText,
): NcOutboxEntry {
  const summaryId = summaryIds[0]
  const { groupHold: _held, ...payload } = entry.payload
  const systemEvent = payload.subject.systemEvent
  return {
    ...entry,
    status: 'pending',
    updatedAt: now,
    payload: {
      ...payload,
      groupedInto: summaryId,
      ...(summaryIds.length > 1 ? { foldedSummaries: summaryIds } : {}),
      ...(rendered !== undefined && rendered.title.length > 0
        ? { renderedTitle: rendered.title }
        : {}),
      ...(rendered !== undefined && rendered.body.length > 0
        ? { renderedBody: rendered.body }
        : {}),
      subject: {
        ...payload.subject,
        ...(systemEvent !== undefined
          ? {
              systemEvent: {
                ...systemEvent,
                data: { ...systemEvent.data, groupedInto: summaryId },
              },
            }
          : {}),
      },
    },
  }
}

/** A row the drain delivers as itself: not group-held, not folded into a summary. */
function isLaneRow(entry: NcOutboxEntry): boolean {
  return entry.payload.groupHold === undefined && entry.payload.groupedInto === undefined
}

function laneKey(entry: NcOutboxEntry): string {
  return `${entry.targetId}\u0000${entry.ruleId}`
}

/**
 * Round-robin across lanes, oldest-first inside each: one lane never takes more than
 * its share of a batch while another lane has due rows. Result keeps pick order.
 */
function pickFairBatch(
  lanes: readonly (readonly NcOutboxEntry[])[],
  size: number,
  freeSlots: (targetId: string) => number,
): readonly NcOutboxEntry[] {
  const out: NcOutboxEntry[] = []
  const taken = new Map<string, number>()
  const deepest = Math.max(0, ...lanes.map((lane) => lane.length))
  for (let depth = 0; depth < deepest && out.length < size; depth += 1) {
    for (const lane of lanes) {
      const entry = lane[depth]
      if (entry === undefined) continue
      const used = taken.get(entry.targetId) ?? 0
      if (used >= freeSlots(entry.targetId)) continue
      taken.set(entry.targetId, used + 1)
      out.push(entry)
      if (out.length >= size) break
    }
  }
  return out
}

/** One entry as a records write: the row body plus the camera on the envelope (D865 removal). */
function outboxPut(entry: NcOutboxEntry): {
  readonly id: string
  readonly deviceId: number
  readonly data: Record<string, unknown>
} {
  return { id: entry.id, deviceId: entry.deviceId, data: entryToRow(entry) }
}

/** The row body: the legacy column map, which the adoption mapper reproduces exactly. */
function entryToRow(entry: NcOutboxEntry): Record<string, unknown> {
  return {
    ruleId: entry.ruleId,
    targetId: entry.targetId,
    deviceId: entry.deviceId,
    recordKind: entry.recordKind,
    recordId: entry.recordId,
    ...(entry.trackId !== undefined ? { trackId: entry.trackId } : {}),
    status: entry.status,
    attempts: entry.attempts,
    nextAttemptAt: entry.nextAttemptAt,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    ...(entry.lastError !== undefined ? { lastError: entry.lastError } : {}),
    payload: entry.payload,
  }
}

/**
 * Every kind a persisted row may carry, for the READ path.
 *
 * This must list the WHOLE union. A kind missing here makes `rowToEntry` answer
 * `null`, and a `null` row is invisible three ways at once: it is not
 * re-hydrated as pending at boot (so a row still queued when the process
 * restarted is dropped on the floor), it never appears in `queryHistory`, and
 * it never appears in the recent-rows scan. `'timelapse'` was missing from this
 * set from the day it shipped — the live deliveries hid it, because an enqueue
 * hands the entry straight to the drain from memory and only a RESTART goes
 * through this function.
 */
const OUTBOX_RECORD_KINDS: ReadonlySet<string> = new Set<NcOutboxRecordKind>([
  'object-event',
  'track-end',
  'device-event',
  'package-event',
  'audio-event',
  'audio-window',
  'system-event',
  'timelapse',
  'ai-summary',
  'calendar-events',
  'device-report',
  ADDON_RAISE_KIND,
])

function isOutboxRecordKind(x: unknown): x is NcOutboxRecordKind {
  return typeof x === 'string' && OUTBOX_RECORD_KINDS.has(x)
}

/** A stored JSON value is `unknown` — a guard, never a cast. */
function isStoredRow(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x)
}

/** A stored row back to an entry — a guard, never a cast. Exported for the
 *  specs that read the store a centre wrote to. */
export function rowToEntry(id: string, data: Record<string, unknown>): NcOutboxEntry | null {
  const ruleId = data['ruleId']
  const targetId = data['targetId']
  const deviceId = Number(data['deviceId'])
  const recordKind = data['recordKind']
  const recordId = data['recordId']
  const status = data['status']
  const payload = data['payload']
  if (
    typeof ruleId !== 'string' ||
    typeof targetId !== 'string' ||
    !Number.isFinite(deviceId) ||
    !isOutboxRecordKind(recordKind) ||
    typeof recordId !== 'string' ||
    (status !== 'pending' && status !== 'sent' && status !== 'dead') ||
    payload === null ||
    typeof payload !== 'object'
  ) {
    return null
  }
  const trackId = data['trackId']
  const lastError = data['lastError']
  return {
    id,
    ruleId,
    targetId,
    deviceId,
    recordKind,
    recordId,
    ...(typeof trackId === 'string' ? { trackId } : {}),
    status,
    attempts: Number(data['attempts'] ?? 0),
    nextAttemptAt: Number(data['nextAttemptAt'] ?? 0),
    createdAt: Number(data['createdAt'] ?? 0),
    updatedAt: Number(data['updatedAt'] ?? 0),
    ...(typeof lastError === 'string' ? { lastError } : {}),
    // Documented type boundary: the payload JSON round-trips through the
    // settings-store as `unknown`; shape is validated structurally above
    // and consumed defensively by the dispatcher.
    payload: payload as NcOutboxPayload,
  }
}

/** Does this stored payload carry a `replacedBy` stamp? A guard on unknown data, never a cast. */
function isReplacedPayload(payload: unknown): boolean {
  return typeof payload === 'object' && payload !== null && 'replacedBy' in payload
}

/** A projected row back to a {@link NcLastRunRow} — a guard, never a cast. */
function lastRunRow(data: Record<string, unknown>): NcLastRunRow | null {
  const ruleId = data['ruleId']
  const createdAt = Number(data['createdAt'])
  const deviceId = Number(data['deviceId'])
  const status = data['status']
  if (
    typeof ruleId !== 'string' ||
    !Number.isFinite(createdAt) ||
    !Number.isFinite(deviceId) ||
    (status !== 'pending' && status !== 'sent' && status !== 'dead')
  ) {
    return null
  }
  return { ruleId, createdAt, status, deviceId }
}

/** The record kinds a stored rule (`NcRuleStore`) produces; the others come from producers or system paths. */
const RULE_BACKED_KINDS: ReadonlySet<NcOutboxRecordKind> = new Set<NcOutboxRecordKind>([
  'object-event',
  'track-end',
  'device-event',
  'package-event',
  'audio-event',
  'audio-window',
])

/**
 * Is this row a stored rule's, with that rule CONFIRMED gone? The mirror saying "absent" is not
 * enough: a rule row that fails validation is skipped by the load and looks absent too, so the
 * durable store is re-read, and anything but a definite `gone` (an unreadable row, a skipped
 * id, a failed read, an unloaded list) leaves the row pending (D49, D315). Producer and system
 * rows (timelapse, summaries, the alarm announcement, ...) carry no `NcRuleStore` id and are
 * never judged here.
 */
export async function isRuleBackedRowGone(
  rules: NcRuleExistence,
  entry: NcOutboxEntry,
  logger: IScopedLogger,
): Promise<boolean> {
  if (!RULE_BACKED_KINDS.has(entry.recordKind)) return false
  if (!rules.isLoaded() || rules.get(entry.ruleId) !== null) return false
  const skipped = rules.skippedRows()?.some((row) => row.ruleId === entry.ruleId) === true
  try {
    const answer = await rules.reread(entry.ruleId)
    if (answer.kind === 'gone' && !skipped) return true
    logger.warn('outbox row kept — its rule is unreadable, not deleted', {
      tags: { deviceId: entry.deviceId },
      meta: { id: entry.id, ruleId: entry.ruleId, answer: answer.kind, skipped },
    })
  } catch (err) {
    logger.warn('outbox row kept — its rule could not be re-read', {
      tags: { deviceId: entry.deviceId },
      meta: { id: entry.id, ruleId: entry.ruleId, error: String(err) },
    })
  }
  return false
}

/** What {@link isRuleBackedRowGone} asks of the rule store. */
export interface NcRuleExistence {
  isLoaded(): boolean
  get(ruleId: string): unknown
  skippedRows(): readonly { readonly ruleId: string }[] | null
  reread(ruleId: string): Promise<{ readonly kind: 'row' | 'gone' | 'unreadable' }>
}
