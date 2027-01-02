import { z } from 'zod'
import { BecomesOperatorSchema } from '../automation/hold.js'
import { DevicePrincipalMethodSchema } from '../audit/device-principal.js'
import { AutomationConditionOperatorSchema, DeviceIsLeafSchema } from '../automation/when.js'
import { NcTaxonomySchema } from '../catalogs/nc-taxonomy.js'
import { KeepInFrontMinSchema, StoredKeepInFrontMinSchema } from '../notification/keep-in-front.js'
import { LockUserMatchSchema } from '../notification/lock-principal-match.js'
import {
  NotificationOpensOnSchema,
  StoredOpensOnSchema,
  StoredTargetOpensOnSchema,
  TargetOpensOnSchema,
} from '../notification/opens-on.js'
import { type AlarmArmMode, AlarmArmModeSchema, AlarmStateSchema } from './alarm-panel.cap.js'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import { DeviceErrorSeveritySchema } from './error.cap.js'
import { MaskPolygonShapeSchema } from './mask-shape.js'
import {
  AttachmentMediaTypeSchema,
  NotificationActionIconSchema,
  NotificationActionSchema,
  PushActionTypeSchema,
} from './notification-output.cap.js'
import { CamProfileSchema } from './schemas/streaming-shared.js'
import { ServiceReasonSchema, ServiceValueRefSchema } from '../service/refs.js'
import { ServiceMentionsSchema } from '../service/usage.js'
import { TagIdsFieldSchema, TagsFieldSchema } from '../tags/tag.js'
import { ModeClauseSchema } from '../time/site-modes.js'
import { TimeSpecSchema } from '../time/time-spec.js'

/**
 * notification-rules — the Notification Center rule surface (P1 core).
 *
 * Spec: `docs/superpowers/specs/2026-07-22-notification-center-requirements.md`
 * (operator decisions D-1/D-2/D-3 are binding):
 *
 *  - D-2: rule EVALUATION lives in `addon-post-analysis` (the
 *    `notification-center` module), hooked on the durable persistence
 *    moments (object-event insert, TrackCloser.closeExpired) with a
 *    persisted outbox + retry — never the lossy telemetry bus (D8).
 *  - D-3: urgency belongs to the RULE. `delivery: 'immediate'` fires on the
 *    FIRST persisted detection matching the conditions (per-track dedup,
 *    `maxPerTrack` fixed at 1 — see {@link NC_MAX_PER_TRACK_IMMEDIATE});
 *    `delivery: 'track-end'` evaluates the finalized track record at close.
 *  - DISPATCH stays behind `notification-output` (rules reference targets
 *    by id; per-backend params are a passthrough blob capped by the
 *    target kind's own caps/degrade engine).
 *
 * P1 scope: admin-authored rules only (`createdBy` stamped from the
 * server-injected caller identity — the first `caller: 'required'`
 * adopter). The P1 condition subset is: devices, classes(+exclude),
 * minConfidence, admin zones (any/all + exclude), weekly schedule
 * windows, and the optional label/identity/plate matchers. User rules,
 * private zones, per-recipient fan-out and the wider condition table are
 * P2+ (see spec §7).
 *
 * All schemas here are the single source of truth — `NcRule` etc. are
 * `z.infer` exports; no duplicate interfaces (the advanced-notifier
 * schema/interface drift is explicitly not repeated).
 */

// ── Rule domain model ───────────────────────────────────────────────

/**
 * D-3: the trigger/urgency of a rule — which persistence moment evaluates it.
 * The value maps 1:1 onto the evaluated record kind:
 *  - `immediate`     ↔ object-event persist (lowest-latency detection burst)
 *  - `track-end`     ↔ TrackCloser.closeExpired (finalized track record)
 *  - `device-event`  ↔ SensorEventStore insert (doorbell press / sensor state
 *                       change of a LINKED device, one row per linked camera)
 *  - `package-event` ↔ PackageDropDetector object-event insert (a `package`
 *                       delivery / pick-up)
 *
 * `immediate`/`track-end` carry the D-3 urgency semantics; `device-event`/
 * `package-event` are pure trigger kinds (no urgency dimension). Extending
 * this one field keeps the schema additive — a rule still declares exactly
 * one trigger.
 *
 * AUDIO rules add no member here, for the reason occupancy added none: the
 * enum is mirrored by hand in the viewer (`scripts/check-viewer-condition-
 * mirror.ts` fails the build on a member the app cannot render) and every
 * member costs a release train. A sustained-sound rule is therefore an
 * `immediate` rule carrying {@link NcConditions.audio} — the condition is the
 * trigger discriminator, exactly as `occupancy` is on `device-event`.
 */
export const NcDeliverySchema = z.enum([
  'immediate',
  'track-end',
  'device-event',
  'package-event',
  'system-event',
])
export type NcDelivery = z.infer<typeof NcDeliverySchema>

/**
 * Stable Notification Center vocabulary over infrastructure/liveness events.
 * Bus categories are normalized into these intent-level kinds so rules do not
 * depend on a provider's raw event name or payload shape.
 */
export const NcSystemEventKindSchema = z.enum([
  // LIVENESS IS A DEVICE FACT, NOT A CAMERA FACT. These are emitted for every
  // device type the hub knows — a camera, a smart plug, a sensor, a container.
  // Which of them an operator wants to hear about is a property of the RULE
  // ({@link NcSystemEventConditionSchema.shape.deviceTypes}), never of the
  // intake: a filter baked into the producer is a filter nobody can change.
  //
  // They replaced `camera-online` / `camera-offline`, which were produced for
  // EVERY device and read as a camera in both languages. On 2026-08-12 one
  // zigbee plug going offline delivered sixteen "La camera 2018 è offline"
  // notifications, one per sub-entity.
  'device-online',
  'device-offline',
  // The operator's SWITCH, which is not liveness and must never be worded as
  // if it were (D62): a device someone turned off is reported off, never
  // offline and never broken. Fed by `device.disabled` / `device.enabled`,
  // which `deviceManager.setDisabled` emits on a transition of the flag.
  'device-disabled',
  'device-enabled',
  // ── A SUSTAINED STATE, NOT AN EDGE ────────────────────────────────────
  //
  // Every kind above this line is a MOMENT: it happened, it was announced,
  // it is over. A flat battery is not — it is still flat tomorrow, and the
  // operator asked to be told again. These two are therefore the first kinds
  // driven by a durable EPISODE (`alerts/alert-episode.ts`) rather than by a
  // bus event, and the re-notify interval is a cluster setting.
  //
  // `device-battery-low` fires on the BAND crossing the operator's threshold,
  // never on a raw reading: the `battery` slice was measured writing 526 times
  // in 25 minutes with zero value changes, and a reading that oscillates around
  // the edge must not produce pairs of notifications. A BINARY indicator (an HA
  // `binary_sensor` with `device_class=battery`, which has no real level)
  // ignores the threshold entirely — the provider already decided, and its
  // 15 %/100 % stand-ins are not measurements to compare.
  //
  // A device that has NEVER reported a level produces neither kind. Three
  // devices on this installation carried the cap's OLD cold seed
  // (`{percentage: 0, lastUpdated: 0}`, since replaced with `{percentage:
  // null, ...}`, D663); announcing those as flat is the one failure this
  // whole family had to be built around.
  'device-battery-low',
  // The recovery, and the reason it is a KIND rather than a polarity on the
  // one above: an operator who filters on "tell me about flat batteries" must
  // not be shown the ones that got better. It is gated by a cluster flag that
  // defaults ON, and it fires on the LEDGERED band transition — see D141 for
  // the same split between `device-offline` and `device-online`.
  'device-battery-normal',
  // The same pair for a CONSUMABLE — a filter, a brush, a mop pad — and the
  // same machinery: a durable episode, a band transition, a re-notify
  // interval. The subject carries the ITEM (`consumable:<id>:<key>`), because
  // a device has several and one subject for all of them would let the
  // brush's alert cancel the filter's.
  'device-consumable-low',
  'device-consumable-normal',
  'stream-online',
  'stream-offline',
  'node-online',
  'node-offline',
  // A node announcing its OWN restart before it exits (D723), split by the
  // one fact the operator acts on: `node-restarting` is a plain restart (no
  // target version — the node comes back as it was), `node-updating` is the
  // restart an update drives (it names the node and both versions). The same
  // `system.restarting` event carries both; the intake tells them apart with
  // the rule `server-updated` already uses — an update needs a VERSION.
  'node-restarting',
  'node-updating',
  // ── THE TWO SILENT FAILURES ───────────────────────────────────────────
  //
  // Both report a component that is UP and PRODUCING NOTHING, which is the
  // one shape ordinary liveness cannot express: the node is online, the
  // camera is decoding, the session is open — and no work comes out.
  //
  // `node-inference-unavailable`: every accelerator the operator enabled on
  // a node reads unavailable to the live probe. The node keeps answering,
  // keeps looking healthy, and fails every inference it is handed —
  // agent-a absorbed 283k errors in one day exactly like that. The
  // orchestrator ALSO drops such a node from placement, so this event is the
  // only notice an operator gets that their cluster just got smaller.
  //
  // `detection-blind`: a camera with an OPEN detection session that has
  // produced no detection for the blind threshold. A 1h43 blackout on the
  // entrance camera went unnoticed because a blind camera and a quiet camera
  // are byte-identical in every existing signal.
  //
  // `node-decode-failed` (2026-12-21): >= 2 cameras on one node gave up
  // waiting for a first decodable frame with no session on that node
  // decoding one in between. A Mac agent's VideoToolbox decoder stopped
  // answering and every session placed there ended after 45 s for ~8 h, with
  // no notification: `detection-blind` needs an OPEN session, and liveness
  // stayed green. The node is reported, never masked by a software decode.
  //
  // Neither has a paired "recovered" kind: recovery is logged, and a
  // notification that the thing which was broken is no longer broken is a
  // second rule nobody asked for. Add one when an operator does.
  //
  // D907: `detection-blind` now means the camera MOVED (>= 10 min of session
  // time over >= 3 sessions) and the detector produced NOTHING, not even a
  // below-floor candidate. Constant motion with no subject is its own paired
  // class: `motion-noisy` (over a rolling hour with zero detections, motion
  // duty >= 25% or >= 40 sessions) and `motion-calm` (it fell back, or a
  // detection arrived). The body tells the operator to tune the motion zones
  // or sensitivity — the detector is fine.
  'node-inference-unavailable',
  'node-decode-failed',
  'detection-blind',
  'motion-noisy',
  'motion-calm',
  // D931 (2026-10-26): a packages rule's LLM confirm failed closed three
  // times in a row (`package-llm-silent`) and then answered again
  // (`package-llm-answered`). One open notice per camera. Scene-difference
  // parcels are not emitted until the confirm says yes.
  'package-llm-silent',
  'package-llm-answered',
  // ── RECORDING THAT SHOULD BE WRITING AND IS NOT ───────────────────────
  //
  // `recording-stalled`: the camera's recording is ON (enabled, not switched
  // off) and no segment has finalized for the stall window. The idle writer
  // watchdog already re-pins in silence; this is the operator-facing edge.
  // `recording-healthy` is the recovery, split so a "stall only" rule does
  // not announce the cameras that came back.
  // `recording-degraded`: a writer's bounded inner restart budget is spent
  // (restart storm) — different from a quiet gap, and terminal until the
  // next successful segment.
  'recording-stalled',
  'recording-healthy',
  'recording-degraded',
  // ── A DEVICE THAT NEEDS THE OPERATOR (D911) ───────────────────────────
  //
  // The device's own addon raised a critical alert about it (a missing PIN,
  // a rejected credential). It is announced in the devices family, not as
  // `alert-critical`: the same alert episode notifies ONCE, through ONE family.
  // `device-attention-resolved` is the recovery.
  'device-attention-required',
  'device-attention-resolved',
  // ── A COMMAND SOMEBODY GAVE A DEVICE (D1022) ──────────────────────────
  //
  // The hub's transition audit settled a vocabulary action (D983) - an
  // operator, an addon, an automation or a schedule asked, and the device
  // confirmed it, already held it, did not answer, or the call failed. A
  // device's OWN change is never this kind. It is narrowed by vocabulary
  // action ids (`commandActions`), outcome and actor kind; the cap an action
  // belongs to is derived from the action index.
  'device-command',
  // ── A CLIMATE RUNNING WITH A WINDOW OPEN (planning#975) ───────────────
  //
  // The climate-window watch saw a linked window stay open for the alert
  // time while the climate ran. Raised on the climate device; its
  // notification offers one "Turn off" button (`climate.off`, D983).
  'climate-window-open',
  // ── STORAGE LOCATIONS RUNNING OUT (OR UNREADABLE) ─────────────────────
  //
  // Per location, not per camera: free space on the class subtree (D327).
  // `critical` also covers a failed capacity probe (`null`, never folded to
  // 0 — D393). `ok` is the recovery from either band.
  'storage-location-low',
  'storage-location-critical',
  'storage-location-ok',
  // ── A DRAIN'S PROGRESS, SINCE NOBODY GOT ONE (#538) ───────────────────
  //
  // `storage-drain-progress`: a regular ping while a location drains —
  // bytes left, the observed cede rate, the estimated empty date, or
  // unknown fields when the sweep's occupancy read failed (D393). Cadence is
  // the named constant plus once on drain start — no operator knob.
  // `storage-drain-complete` fires once when the location reaches zero.
  'storage-drain-progress',
  'storage-drain-complete',
  // ── THE THIRD SILENT FAILURE: A RUNNER NOBODY WILL RESTART ────────────
  //
  // `addon-crash-loop` is the D6 crash circuit-breaker having given up. The
  // breaker is right to stop respawning a runner that crashed
  // `MAX_CRASHES_IN_WINDOW` times inside `CRASH_WINDOW_MS` — an infinite
  // respawn loop is worse — but until 2026-08-18 it did so in SILENCE. Three
  // cameras were unplugged, three unhandled ffmpeg spawn errors (EAGAIN)
  // killed the `recorder` runner, the breaker tripped, and every recording
  // capability answered "provider not available" for three hours and fifteen
  // minutes while `/health` returned 200 and no event was emitted at all.
  //
  // It is NODE-scoped and carries no device: a runner is not a camera, and
  // the addons it hosted are named in the sentence rather than filtered on.
  // Terminal by construction — nothing will clear it but an operator — so it
  // has no paired "recovered" kind for the same reason the two above do not.
  'addon-crash-loop',
  'addon-update-available',
  'server-update-available',
  // The SHELL the node runs inside is behind the release contract — a Docker
  // image from a repository nothing rebuilds (2026-08-02), an Electron bundle
  // older than the closure it launches. It is its own kind rather than a
  // variant of `server-update-available` because it is the opposite fact:
  // `runningVersion` can be perfectly current, which is exactly why every
  // existing surface said "up to date" on a hub whose image was 13 days old.
  // Purely informative — no node can replace its own shell (D437).
  'wrapper-update-available',
  // ── THE ALARM PANEL'S OWN LIFECYCLE ───────────────────────────────────
  //
  // The panel is a DEVICE and its transitions are facts about the
  // installation, so they are ordinary system events: "tell me when the alarm
  // goes off" is authored exactly like "tell me when a node goes away", and the
  // engine keeps no alarm branch. Emitted once per TRANSITION by
  // `NcAlarmPanelDevice.publish()` — never on the first publish after a
  // restart, or every deploy would announce an arm nobody performed.
  //
  // `alarm-triggered` is the one that can carry the pictures: when the trigger
  // came from a rule's `onTrigger` sequence, the event is stamped with that
  // rule and its subject, and the notification is COMBINED — alarm words,
  // rule media, one row. See `alarm-trigger-source.ts` in the addon.
  //
  // `alarm-arming` is the EXIT DELAY, and it is a separate kind rather than a
  // variant of `alarm-armed` for one reason: it is the only alarm notification
  // that arrives while the operator can still act on it. "Away armed" lands
  // after the countdown, when a mode that protects nothing is already the
  // state; "arming, 30s" lands at the start of it, with a Disarm button and
  // thirty seconds to use it. It is emitted only when an exit delay actually
  // runs — `exitDelaySec: 0` arms straight from `disarmed` and produces
  // exactly one notification, not two.
  //
  // `alarm-arm-refused` is the one that reports something NOT happening: an
  // arm the panel turned down because a contact the mode covers reads open.
  // It is a kind rather than a variant of `alarm-armed` because it is the
  // opposite fact — the panel is still disarmed — and an operator who
  // filters on "armed" must not be shown the arms that never took effect.
  'alarm-triggered',
  'alarm-armed',
  'alarm-disarmed',
  'alarm-arming',
  'alarm-arm-refused',
  // The entry delay started: a covered sensor tripped and the siren follows
  // unless someone disarms first.
  'alarm-pending',
  // The panel re-armed itself after a bounded siren (`triggeredDurationSec`).
  'alarm-rearmed',
  // A covered sensor was bypassed or restored; `textParams.event` is
  // `ignored` or `lifted`.
  'alarm-sensor-bypass',
  // The arm went ahead because the openings could not be read (D49: an
  // unreadable state never blocks, and never goes unreported).
  'alarm-check-failed',
  // A lock the alarm told to lock did not end up locked (it jammed, stayed
  // unlocked, did not answer, or the command failed). Said once per problem.
  'alarm-lock-failed',
  // Completed (not merely available) package/server updates, plus a footage
  // export that finished rendering. `addon-updated` is coalesced across a
  // 30 s window so a bulk job is one notification of N addons, not N pushes.
  'addon-updated',
  'server-updated',
  'export-completed',
  // A whole backup RUN, not one destination — see
  // `EventCategory.BackupRunCompleted`. The message carries how many
  // destinations won and how many did not, because a run where two of three
  // succeeded is not a clean success and must not read as one.
  'backup-completed',
  // An event an ADDON declared itself (planning#855): `addon.event`, one kind
  // for all of them. Which one is the rule's `addonEventKinds` (qualified ids,
  // `<addonId>/<kind>`), and the payload is frozen into `{{payload_<key>}}`.
  'addon-event',
  // ── THE ALERT CENTRE'S EPISODES ───────────────────────────────────────
  //
  // The alert centre sends nothing of its own: a critical or error alert
  // reaches the operator ONLY through a rule on these kinds. One notification
  // per alert EPISODE (a re-emit of an open alert never repeats it; a new
  // episode after completion does). `alert-critical-resolved` closes a critical
  // episode; an `error` episode announces its opening only.
  'alert-critical',
  'alert-error',
  'alert-critical-resolved',
  // ── A NOTIFICATION RULE THAT CANNOT WORK ──────────────────────────────
  //
  // `rule-broken`: a stored rule the centre cannot load (its row fails the
  // schema), or one that still names a device or a delivery target the prune
  // CONFIRMED deleted (two answered directory reads + `getDevice === null`,
  // D49) and therefore kept and switched off. One edge per rule per distinct
  // set of reasons; an unanswered read raises nothing. `rule-repaired` is the
  // clear. Camera 108's stream-offline rule had been skipped silently for
  // four days before this existed (2026-10-22).
  'rule-broken',
  'rule-repaired',
  // ── LEGACY TAIL — parsed, never produced, never offered ───────────────
  //
  // These are the pre-generic names. They stay in the enum for two durable
  // readers, and for nothing else:
  //
  //   - OUTBOX + HISTORY ROWS enqueued before the rename froze their kind, and
  //     the history VIEW parses it back out through this enum. Dropping the
  //     member would make one old row poison the whole history call.
  //   - The operator's LIVE RULE still carries them until it is migrated
  //     (kinds → `device-*` plus `deviceTypes: ['camera']`). A rule that fails
  //     to parse is a rule that vanishes from the editor.
  //
  // They match nothing: the intake produces only the generic kinds, so a rule
  // still carrying one is a rule that cannot fire — which is why the migration
  // is a note in the release, not an optional cleanup.
  //
  // DELETE THEM when no outbox row older than `OUTBOX_RETENTION_MS` can carry
  // one and every rule has been migrated.
  'camera-online',
  'camera-offline',
  'camera-disabled',
  'camera-enabled',
])
export type NcSystemEventKind = z.infer<typeof NcSystemEventKindSchema>

/** The legacy tail of {@link NcSystemEventKindSchema} — see its docblock. */
export const NC_LEGACY_SYSTEM_EVENT_KINDS: readonly NcSystemEventKind[] = [
  'camera-online',
  'camera-offline',
  'camera-disabled',
  'camera-enabled',
]

const NC_LEGACY_SYSTEM_EVENT_KIND_SET = new Set<string>(NC_LEGACY_SYSTEM_EVENT_KINDS)

/**
 * The kinds a rule may be AUTHORED with — every schema member except the
 * legacy tail. Editors render THIS list; the schema still parses the tail so a
 * durable row (and an unmigrated rule) survives being read.
 */
export const NC_AUTHORABLE_SYSTEM_EVENT_KINDS: readonly NcSystemEventKind[] =
  NcSystemEventKindSchema.options.filter((kind) => !NC_LEGACY_SYSTEM_EVENT_KIND_SET.has(kind))

/**
 * The panel's transitions, as ONE list.
 *
 * Named here rather than spelled out at each of the four sites that need them
 * (the emitter, the intake, the editor group, the combined-notification gate),
 * because a transition added to the enum and forgotten at one of them is an
 * alarm state nobody can be notified about. That is exactly what this list
 * failed to prevent while it held three: `alarm-arming` was the fourth.
 *
 * In LIFECYCLE order, which is the order an editor lists them in and the order
 * a person experiences them — not the order they were added.
 */
export const NC_ALARM_SYSTEM_EVENT_KINDS: readonly NcSystemEventKind[] = [
  'alarm-arm-refused',
  'alarm-check-failed',
  'alarm-arming',
  'alarm-armed',
  'alarm-pending',
  'alarm-triggered',
  'alarm-rearmed',
  'alarm-sensor-bypass',
  'alarm-lock-failed',
  'alarm-disarmed',
]

/**
 * The SUSTAINED device-health family — a battery or a consumable below the
 * operator's threshold, and its recovery. Named once because three readers
 * need the same four: the viewer's dedicated "battery and consumables" rule
 * section (a stored system rule whose kinds are ALL in this family is shown
 * there), both editors' warning when these kinds meet a `deviceTypes` filter
 * (the filter that silenced the live rule for two weeks — D636), and the
 * catalog parity spec.
 */
export const NC_BATTERY_CONSUMABLE_SYSTEM_EVENT_KINDS: readonly NcSystemEventKind[] = [
  'device-battery-low',
  'device-battery-normal',
  'device-consumable-low',
  'device-consumable-normal',
]

/**
 * The two kinds a RULE's consumable threshold speaks about (D642). Named once:
 * the filter scoping (`systemEventFilterApplies`), the hub's threshold census
 * and both editors read it.
 */
export const NC_CONSUMABLE_SYSTEM_EVENT_KINDS: readonly NcSystemEventKind[] = [
  'device-consumable-low',
  'device-consumable-normal',
]

/**
 * The consumable threshold a rule that does not state one judges at (D642).
 * The operator's number ("default 15 %, configurable on the rule"), and the
 * value the cluster-wide setting it replaces shipped with.
 */
export const NC_CONSUMABLE_LOW_PERCENT_DEFAULT = 15

/**
 * The highest consumable threshold a rule may state (D642 review M1): 100 minus
 * the band's 5-point recovery hysteresis (`consumable-band.ts`). Above it the
 * recovery point passes 100 % and an episode could never clear, even for a
 * part just replaced. A spec in the notification centre pins the sum.
 */
export const NC_CONSUMABLE_LOW_PERCENT_MAX = 95

/**
 * One coherent system-event condition. `kinds` is the required opt-in safety
 * gate; the remaining lists are optional narrowing filters relevant to the
 * selected kinds.
 */
/** How a settled command can be filtered (D1022): a device's own change is not a command. */
export const NC_COMMAND_OUTCOMES = ['ok', 'failed'] as const
/** Who gave a command, as the transition audit names the actor (D1022). */
export const NC_COMMAND_ACTOR_KINDS = [
  'user',
  'addon',
  'action',
  'scheduler',
  'composition',
  'node',
] as const

export const NcSystemEventConditionSchema = z.object({
  kinds: z.array(NcSystemEventKindSchema).min(1),
  deviceIds: z.array(z.number().int()).min(1).optional(),
  /**
   * Narrow a `device-*` kind to these device TYPES (`DeviceType` values —
   * `camera`, `switch`, `sensor`, `container`, …). Absent = every type, which
   * is what a liveness rule means when nobody said otherwise.
   *
   * This is where "only my cameras" is expressed, and it lives on the rule for
   * one reason: the intake cannot know which devices this household cares
   * about, and a producer-side filter is one no operator can change. Fails
   * CLOSED — a subject whose device type is unknown (an id the device mirror
   * does not carry) matches no `deviceTypes` list.
   */
  deviceTypes: z.array(z.string().min(1)).min(1).optional(),
  /**
   * Devices this rule NEVER speaks about, whatever else matched. Scoped to the
   * same kind family as `deviceIds` (`systemEventFilterApplies(kind,
   * 'deviceIds')`) and applied AFTER it: include first, then exclude. A
   * consumable subject (`consumable:<id>:<key>`) is excluded by its device id.
   *
   * It never fails closed: a subject that carries no device id is not in the
   * list, so it is not excluded. "Every battery except the one thermometer that
   * reads 0 % forever" is the question this answers — expressed as an include
   * list it would have to name every other battery device, and every device
   * adopted later would be silently left out (D636).
   */
  excludeDeviceIds: z.array(z.number().int()).min(1).optional(),
  nodeIds: z.array(z.string().min(1)).min(1).optional(),
  packageNames: z.array(z.string().min(1)).min(1).optional(),
  /**
   * `addon-event` only (planning#855): the qualified ids (`<addonId>/<kind>`)
   * this rule speaks about. Required when the kind is selected — the hub refuses
   * the rule otherwise. An id the registry does not declare NOW still stores: the
   * rule keeps its words and simply fires nothing until the addon declares it.
   */
  addonEventKinds: z.array(z.string().min(3)).min(1).optional(),
  /**
   * `device-command` only: the vocabulary ACTION IDS (D983, `powerSource.forceRestart`)
   * this rule speaks about - the same dictionary the automation action blocks
   * pick from, plus the commands only told by name (`timedRun.runFor`, D1315).
   * The hub refuses any other id.
   */
  commandActions: z.array(z.string().min(1)).min(1).optional(),
  /**
   * `device-attention-*` only: the fault CODES this rule speaks about (the
   * integration declares them through `error.listFaultTypes`; free text is
   * accepted too). Absent or empty = any fault. The rule matches when any
   * fault of the episode is in the list.
   */
  faultCodes: z.array(z.string().min(1)).optional(),
  /**
   * `device-attention-*` only: the fault TIERS this rule speaks about. Absent
   * or empty = every tier, a warning included. A critical device alert that is
   * not a fault counts as `error`.
   */
  faultSeverities: z.array(DeviceErrorSeveritySchema).optional(),
  /** `device-command` only: whether the call returned (`ok`) or threw (`failed`). A device's own change is not a command. */
  commandOutcomes: z.array(z.enum(NC_COMMAND_OUTCOMES)).min(1).optional(),
  /** `device-command` only: who asked (`user`, `addon`, `action`, `scheduler`, `composition`, `node`). */
  commandActorKinds: z.array(z.enum(NC_COMMAND_ACTOR_KINDS)).min(1).optional(),
  /**
   * At or below this remaining-life %, a consumable is LOW for THIS rule
   * (D642). Absent = {@link NC_CONSUMABLE_LOW_PERCENT_DEFAULT}; at most
   * {@link NC_CONSUMABLE_LOW_PERCENT_MAX}, so every episode can recover. Scoped to the
   * consumable kinds (`systemEventFilterApplies`) and to the device-events
   * family; ignored on every other kind.
   *
   * It is a property of the RULE because the operator decided so: a rule at
   * 25 must be told about a filter at 20 %, a rule at 10 must not. The hub
   * keeps one episode per (threshold, device, item) — its own hysteresis, its
   * own reminder — and a rule hears only the episode judged at ITS threshold,
   * exactly as an occupancy rule hears only the edge of its own count. A
   * provider's own `replace` verdict is low at every threshold.
   */
  consumableLowPercent: z.number().int().min(1).max(NC_CONSUMABLE_LOW_PERCENT_MAX).optional(),
  /**
   * `device-consumable-*` only (planning#1135): the consumable KEYS (`sensor`,
   * `foodTank`, the key the provider declares on the device's consumables) this
   * rule speaks about. Absent or empty = every consumable. A subject whose key
   * cannot be read fails CLOSED under a non-empty list. The state summary honours it.
   */
  consumableKeys: z.array(z.string().min(1)).optional(),
  /**
   * `device-consumable-*` only: consumable KEYS this rule never speaks about,
   * applied after {@link consumableKeys}. Absent or empty = nothing excluded.
   * Lets a general device rule stop reporting the items a dedicated rule owns.
   */
  excludeConsumableKeys: z.array(z.string().min(1)).optional(),
})
export type NcSystemEventCondition = z.infer<typeof NcSystemEventConditionSchema>

/** The consumable threshold a system-event condition judges at (D642). */
export function consumableLowPercentOf(condition: NcSystemEventCondition): number {
  return condition.consumableLowPercent ?? NC_CONSUMABLE_LOW_PERCENT_DEFAULT
}

/**
 * `maxPerTrack` for `immediate` rules is FIXED at 1 (D-3): a single track
 * fires an immediate rule at most once, enforced durably by the outbox
 * unique key `(ruleId, trackId, targetId)`. Not a rule field in P1.
 */
export const NC_MAX_PER_TRACK_IMMEDIATE = 1

// ── Snooze bounds ───────────────────────────────────────────────────
//
// Declared HERE, far from the snooze section they belong to, because
// `NcRuleInputSchema.snoozeOptions` bounds itself on the ceiling and a `const`
// read at module-eval time cannot be declared below its reader.

/** Hard ceiling on a window (24h). A snooze that could not expire would be an
 *  outage the operator asked for once and forgot. */
export const NC_SNOOZE_MAX_MINUTES = 1440

/**
 * The durations a notification offers when its rule does not say otherwise.
 *
 * MINUTES: half an hour, two hours and a day (operator, 2026-12-15). A quiet
 * spell shorter than half an hour is rarely worth a button, and a day is the
 * ceiling ({@link NC_SNOOZE_MAX_MINUTES}).
 *
 * Resolved in CODE (`snoozeChoices`), never as a Zod default — see
 * {@link NcRuleInputSchema.shape.snoozeOptions} for why the distinction is
 * load-bearing.
 */
export const NC_DEFAULT_SNOOZE_MINUTES: readonly number[] = [30, 120, 1440]

/** One weekly activation window. `startMinute > endMinute` crosses midnight; `endMinute` 1440 is the end of the day. */
export const NcScheduleWindowSchema = z.object({
  /** Days of week the window STARTS on (0 = Sunday … 6 = Saturday). */
  days: z.array(z.number().int().min(0).max(6)).min(1),
  startMinute: z.number().int().min(0).max(1439),
  endMinute: z.number().int().min(0).max(1440),
  /**
   * Sun-aware range (e.g. sunset to sunrise+30). When present and the caller knows the
   * site location it decides; `startMinute`/`endMinute` stay as the clock fallback (site
   * unknown, polar day, or a consumer that is clock-only).
   */
  between: z.object({ from: TimeSpecSchema, to: TimeSpecSchema }).optional(),
})
export type NcScheduleWindow = z.infer<typeof NcScheduleWindowSchema>

/** Weekly schedule — OR of windows; absence on the rule = always active. */
export const NcScheduleSchema = z.object({
  windows: z.array(NcScheduleWindowSchema).min(1),
  /** IANA timezone; default = hub host timezone. */
  timezone: z.string().optional(),
  /** Active OUTSIDE the windows (e.g. "only outside business hours"). */
  invert: z.boolean().optional(),
  /**
   * The season / holiday the site must be in (planning#1137). ANDed AFTER the windows and the
   * invert: `invert` flips the windows only.
   */
  modes: ModeClauseSchema.optional(),
})
export type NcSchedule = z.infer<typeof NcScheduleSchema>

/**
 * How a system-event rule of the `device-events` or `system` family speaks
 * (D647): at once, per event (`instant`, the only behaviour before D647), or
 * as a STATE SUMMARY at the end of each window of `schedule`.
 */
export const NcSystemEventDeliveryModeSchema = z.enum(['instant', 'summary'])
export type NcSystemEventDeliveryMode = z.infer<typeof NcSystemEventDeliveryModeSchema>

/** The three moments a system-event rule may speak at; the editor's chips (D1019). */
export const NcSystemEventDeliveryToggleSchema = z.enum(['activation', 'deactivation', 'schedule'])
export type NcSystemEventDeliveryToggle = z.infer<typeof NcSystemEventDeliveryToggleSchema>

/**
 * How a summary window is SENT (D698): `rule` (absent) = ONE notification with
 * every section; `section` = one notification per section with something to
 * say (an unavailable section included), each titled by its section.
 */
export const NcStateSummarySplitSchema = z.enum(['rule', 'section'])
export type NcStateSummarySplit = z.infer<typeof NcStateSummarySplitSchema>

/**
 * `summary`: the rule sends NOTHING per event. When a window of `schedule`
 * CLOSES, it sends one notification with the current state of its kinds
 * (low batteries, consumables to replace, devices offline, updates
 * available, ...), after its own filters — or, with `split: 'section'`
 * (D698), one notification per section. Nothing to report sends nothing.
 * The schedule is the ordinary `NcSchedule` (weekly windows, IANA timezone,
 * midnight crossing); the send time is each window's END. Refused on the
 * `alarm` family, which stays instant (`systemEventDeliveryProblems`).
 */
export const NcSystemEventDeliverySchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('instant') }),
  z.object({
    mode: z.literal('summary'),
    schedule: NcScheduleSchema,
    split: NcStateSummarySplitSchema.optional(),
  }),
  // A combination of delivery modes (D1019). `instant` and `summary` above stay
  // parseable (the installed viewer and every stored row) and are normalised to
  // this shape on load; the editors write only this one.
  z.object({
    mode: z.literal('modes'),
    /** The bad edge, and every kind that has a single edge. */
    onActivation: z.boolean(),
    /** The recovery edges of the classes of the selected kinds (derived, never stored per kind). */
    onDeactivation: z.boolean(),
    /** A state summary at the end of each window; absent = no summary. */
    onSchedule: z
      .object({
        schedule: NcScheduleSchema,
        grouping: NcStateSummarySplitSchema,
        /**
         * planning#1224. `true`: the scheduled send is the rule's own title and body, exactly as
         * written — no `{{summaryText}}` appended, a blank body stays blank. The summary
         * variables still resolve where the operator wrote them. Absent/false = a state summary.
         */
        verbatim: z.boolean().optional(),
      })
      .optional(),
  }),
])
export type NcSystemEventDelivery = z.infer<typeof NcSystemEventDeliverySchema>
/** The normalised shape (D1019): what every stored rule becomes on load, and the only one an editor writes. */
export type NcSystemEventModesDelivery = Extract<NcSystemEventDelivery, { mode: 'modes' }>

/** A rule's own floor for a finished appliance cycle (planning#1224); a stated field is a floor. */
export const NcApplianceCycleFloorSchema = z.object({
  minDurationSec: z.number().int().min(0).optional(),
  minEnergyKwh: z.number().min(0).optional(),
})
export type NcApplianceCycleFloor = z.infer<typeof NcApplianceCycleFloorSchema>

/**
 * One user a lock rule is limited to (planning#1234): the name as the lock reports it, or the
 * lock's own slot on one device. At least one is set. The matcher is `lockUserMatches`.
 */
export const NcLockUserMatchSchema = LockUserMatchSchema
export type NcLockUserMatch = z.infer<typeof NcLockUserMatchSchema>

/** Fuzzy plate matcher — OCR noise makes exact match useless (spec row 12/13). */
export const NcPlateMatcherSchema = z.object({
  /**
   * Plate texts (or gallery vehicle names) to match. EMPTY = **any plate the
   * pipeline could read** — the plate half of "no selection = no narrowing",
   * and the switch that says this rule is about vehicles that were IDENTIFIED
   * rather than merely seen. A subject carrying no plate still fails.
   *
   * The `.min(1)` this used to carry made that state unauthorable; nothing has
   * ever persisted an empty list, so widening it cannot change an existing rule.
   */
  values: z.array(z.string().min(1)),
  /** Max Levenshtein distance after normalization (uppercase alphanumeric). */
  maxDistance: z.number().int().min(0).max(3).default(1),
})
export type NcPlateMatcher = z.infer<typeof NcPlateMatcherSchema>

/**
 * Occupancy condition (DEVICE-EVENT trigger). Fires on a ZoneAnalytics
 * occupancy edge for a device — optionally narrowed to a single admin
 * `zoneId` and/or object `className`. `op` selects the edge/threshold:
 *  - `became-occupied` (default) — count crossed 0 → ≥ `count`
 *  - `became-free`               — count crossed ≥ `count` → below it
 *  - `>=` / `<=`                 — count is at/over or at/under `count`
 * `sustainSeconds` requires the condition hold continuously that long
 * before firing (debounces flicker; 0 = fire on the first matching edge).
 * Fail-closed: no ZoneAnalytics snapshot / missing zone / null snapshot ⇒
 * the condition never matches. Confirmed edge-state survives addon restarts
 * (declared SQLite collection, reseeded on boot).
 */
export const NcOccupancyConditionSchema = z.object({
  /** Admin zone id to scope the count to; absent = whole-frame occupancy. */
  zoneId: z.string().optional(),
  /** Object class to count; absent = any class. */
  className: z.string().optional(),
  op: z.enum(['became-occupied', 'became-free', '>=', '<=']).default('became-occupied'),
  count: z.number().int().min(0).default(1),
  sustainSeconds: z.number().int().min(0).max(3600).default(15),
})
export type NcOccupancyCondition = z.infer<typeof NcOccupancyConditionSchema>

/**
 * The dBFS floor the analyzer reports on digital silence
 * (`AudioAnalyzerProvider.analyseChunk`: `dbfs = rms > 0 ? 20*log10(rms) : -96`).
 *
 * It is the lower bound of {@link NcAudioConditionSchema.shape.dbThreshold} for
 * one reason worth stating out loud: **the scale is dBFS and it is
 * NEGATIVE-GOING** — `0` is full scale and silence reads as a large negative
 * number. An operator (or a UI) that writes `60` meaning "60 decibels, quite
 * loud" would author a threshold NO sample can ever reach, and the rule would
 * look broken rather than mis-configured. The schema range rejects it instead.
 *
 * Untouched by the D459 scale correction, and structurally so: -96 dBFS is
 * where 16-bit digital silence sits on ANY decoder, right or wrong. It
 * describes the container, not a calibration made through one.
 *
 * @dbfs-era scale-bound
 */
export const NC_AUDIO_DBFS_FLOOR = -96

/**
 * Audio condition (IMMEDIATE trigger) — a rule on SOUND, not on a picture.
 *
 * **TWO EXCLUSIVE MODES** (operator decision 2026-08-14, D157). Which one a
 * rule is in is not a stored field — it is WHICH FILTER the rule carries, so
 * there is no second switch that can disagree with the first and every rule
 * authored before the decision migrates for free (`audioModeOf`):
 *
 *  - **LABEL mode — `labels` present.** The rule fires when `confirmHits`
 *    labelled frames land inside `confirmWindowSec` (default 2 in 5 s).
 *    `hitPercent` and `samplingSeconds` are still ignored — a percentage of
 *    frames is the wrong question for a classifier that labels 1–3 frames
 *    per episode. The count window is the brake that drops a single-frame
 *    false positive; the rule's own `throttle` cooldown is the other. The
 *    per-label confidence floor is the analyzer's (`classificationMinScore`,
 *    per device) — a label only reaches this condition if the classifier was
 *    already confident enough. `confirmHits: 1` restores first-frame fire.
 *  - **LEVEL mode — `dbThreshold` present, no labels.** The sampling window IS
 *    the condition: at least `hitPercent`% of the samples over
 *    `samplingSeconds` must be at or above `dbThreshold` dBFS (see
 *    {@link NC_AUDIO_DBFS_FLOOR}: negative-going, `0` = full scale). The window
 *    must be FULL before it can match — a window open for two of its ten
 *    seconds is 100% of nothing.
 *
 * **Why label mode has no window.** It had one, and it never fired: the
 * analyzer emits ~1 audio frame per second but YAMNet only LABELS one to three
 * of them per episode, even through continuous crying. The measured maximum
 * `hitPercent` over the whole live history was 40 — under the shipped default
 * of 60, so a label rule could not fire at all, ever. A percentage of frames is
 * the wrong question to ask of a sparse classifier.
 *
 * **Fail-closed when NEITHER is given** — every sample would be a trivial hit
 * and the rule would fire on silence. The schema cannot express "exactly one
 * of" without becoming a ZodEffects the cap path would have to special-case, so
 * the exclusivity is enforced where every editor writes (`patchAudio`) and a
 * legacy rule carrying both resolves to LABEL (the mode that fires).
 *
 * Labels are the audio macro classes (`AUDIO_MACRO_LABELS` / the NC taxonomy's
 * `audio-*` ids). Both spellings are accepted — the matcher normalizes the
 * `audio-` prefix away on both sides, so a picker that offers taxonomy ids and
 * an operator who typed `dog` mean the same thing.
 */
export const NcAudioConditionSchema = z.object({
  /** LABEL MODE: audio macro labels. Present ⇒ count-in-window confirm. */
  labels: z.array(z.string().min(1)).min(1).optional(),
  /** LEVEL MODE: floor in dBFS (negative-going, `0` = full scale). */
  dbThreshold: z.number().min(NC_AUDIO_DBFS_FLOOR).max(0).optional(),
  /** LEVEL MODE ONLY: percentage of the window's samples that must be hits (1–100). */
  hitPercent: z.number().int().min(1).max(100).default(60),
  /** LEVEL MODE ONLY: length of the sampling window in seconds. */
  samplingSeconds: z.number().int().min(1).max(300).default(10),
  /**
   * LABEL MODE: how many labelled frames must land inside
   * {@link NcAudioConditionSchema.shape.confirmWindowSec} before dispatch.
   * Absent ⇒ 2 (the matcher default). `1` is first-frame fire.
   */
  confirmHits: z.number().int().min(1).max(20).optional(),
  /** LABEL MODE: the window those frames must share, in seconds. Absent ⇒ 5. */
  confirmWindowSec: z.number().int().min(1).max(60).optional(),
})
export type NcAudioCondition = z.infer<typeof NcAudioConditionSchema>

/**
 * Which zone-crossing DIRECTION a rule accepts (`ObjectEvent.zoneCrossing`).
 *
 * The values are not symmetric, and deliberately so — the absent value has to
 * mean exactly what every rule authored before this condition existed already
 * does:
 *  - `enter` — entries and every NON-crossing record (movement state,
 *    package, sensor). Exits are rejected. **This is the absent behaviour**:
 *    an operator who never asked for exits must not start receiving them.
 *  - `exit`  — ONLY an exit crossing. A record that is not a crossing at all
 *    fails closed, because "the car left the drive" is a question about a
 *    boundary, not about a detection.
 *  - `any`   — no direction filter; entries, exits and non-crossings alike.
 *
 * A rule asking for a direction should normally also scope `zones`, which the
 * engine evaluates against the crossed zone as well as the current membership
 * (an exit's membership no longer contains the zone it just left).
 */
export const NcCrossingSchema = z.enum(['enter', 'exit', 'any'])
export type NcCrossing = z.infer<typeof NcCrossingSchema>

/**
 * Which edge of a BOOLEAN sensor fires a device-event rule (D640).
 *  - `raised`  — the sensor went high: water detected, smoke, open, tampered.
 *  - `cleared` — it went back: dry, clear, closed.
 *  - absent    — both edges, which is what every rule authored before this did.
 *
 * There is no third member for "both": absence already says it, and a value
 * that means the same as absence is a second way to write one rule.
 */
export const NcSensorTransitionSchema = z.enum(['raised', 'cleared'])
export type NcSensorTransition = z.infer<typeof NcSensorTransitionSchema>

/**
 * "A sensor that STAYS in a state" (planning#1145) — the open-too-long alert.
 * A device-event rule carrying it fires ONLY on the dwell, never on a plain
 * edge, and is exclusive with {@link NcSensorTransitionSchema} (the hub refuses
 * both on one rule).
 *  - `state`           — which level is held: `raised` (open, wet, unlocked…)
 *                        or `cleared` (closed, dry, locked…).
 *  - `afterSec`        — how long it must have been held before the first fire.
 *  - `repeatEverySec`  — say it again at this interval while it is still held.
 *                        Absent = once (the default).
 *  - `maxRepeats`      — stop repeating after this many repeats.
 *  - `notifyOnEnd`     — one follow-up when the held state ends, but only if
 *                        at least one dwell notification went out.
 */
export const NcSensorDwellSchema = z.object({
  state: NcSensorTransitionSchema,
  afterSec: z.number().int().min(1).max(86_400),
  repeatEverySec: z.number().int().min(60).optional(),
  maxRepeats: z.number().int().min(1).optional(),
  notifyOnEnd: z.boolean().optional(),
})
export type NcSensorDwell = z.infer<typeof NcSensorDwellSchema>

/** Admin-zone membership condition (zone IDs as stamped by the ZoneEngine). */
export const NcZoneConditionSchema = z.object({
  ids: z.array(z.string().min(1)).min(1),
  /**
   * LEGACY quantifier over `ids`. Absent = `any` (at least one visited), which
   * is what both editors mean and all they write since D690: "all of" was
   * removed from the editors because on an immediate rule it asked one
   * detection to stand in every zone at once. Still ACCEPTED, and `all` still
   * evaluated, so a stored rule keeps parsing and meaning what it meant.
   */
  match: z.enum(['any', 'all']).optional(),
})
export type NcZoneCondition = z.infer<typeof NcZoneConditionSchema>

/**
 * The P1 condition set — a flat AND of groups; absent group = pass;
 * membership lists are OR within the list (spec §2.3).
 */
// ── Rule actions — a rule runs existing Actions, by id ─────────────

/**
 * What a rule or a button runs: an **Action** of the `actions` surface
 * (`internal:<uuid>` or an addon's), by id, and nothing else (planning#473).
 *
 * The notification centre has no step vocabulary of its own. The steps, the
 * device-scope boundary, the stop-at-first-failure, the throttle
 * (`minDelaySec`), the variables and the runs ledger all belong to the Action;
 * an operator edits them in ONE place (the Actions page) and a rule points at
 * the result. A rule can be authored by a non-admin (personal rules), which is
 * safe for the same reason: it can only name an Action an admin already wrote.
 */
export const NcActionIdSchema = z.string().min(1)

/** Action ids one hook edge runs, in order. Capped so a slot never becomes a second editor. */
export const NcHookActionIdsSchema = z.array(NcActionIdSchema).max(4)
export type NcHookActionIds = z.infer<typeof NcHookActionIdsSchema>

/**
 * One button carried by the notification, running an Action on tap.
 *
 * **Read this before adding a button that does something physical.** The tap
 * arrives over a link that travelled through third-party infrastructure — ntfy,
 * a push relay, whatever forwarded the message — and the callback's ONLY
 * authority is the token in that link: single-use, short-lived, bound to this
 * one action of this one notification. It does not identify who tapped.
 * Whoever holds the notification can run the button, once, inside the window.
 * That is the operator's explicit choice (2026-08-05), and `destructive` is a
 * rendering hint, not a second gate. [D47](decisions/adr-0047.md).
 */
export const NcRuleNotificationButtonSchema = z.object({
  /** Stable id — travels in the callback and identifies the button in logs. */
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(40),
  /** The Action the tap runs. The dispatcher drops a button whose Action does
   *  not exist rather than minting a token for nothing. */
  actionId: NcActionIdSchema,
  icon: NotificationActionIconSchema.optional(),
  destructive: z.boolean().optional(),
  /** Ask for confirmation on a page before the Action runs; the tap opens the
   *  page, and only the page's confirm runs it. */
  confirm: z.boolean().optional(),
})
export type NcRuleNotificationButton = z.infer<typeof NcRuleNotificationButtonSchema>

/**
 * What a rule runs, by hook edge.
 *
 * Each hook appears here only with an edge that produces it:
 *
 *  - `onActivation` / `onDeactivation` — `setRuleEnabled`
 *  - `onTrigger` — a positive/raised match
 *  - `onTriggerOff` — a clear/leave match (`sensorRaised === false`, occupancy
 *    leave). A delivery with no clear edge never produces this hook.
 */
export const NcRuleActionsSchema = z.object({
  onActivation: NcHookActionIdsSchema.optional(),
  onDeactivation: NcHookActionIdsSchema.optional(),
  /** Runs on a positive / raised match. */
  onTrigger: NcHookActionIdsSchema.optional(),
  /** Runs on a clear / leave match, when the subject carries one. */
  onTriggerOff: NcHookActionIdsSchema.optional(),
  /**
   * Buttons the NOTIFICATION carries, each running one Action when tapped.
   * Deliberately a REFERENCE — a button that could define its own steps would
   * be a parallel actuation vocabulary.
   */
  buttons: z.array(NcRuleNotificationButtonSchema).max(8).optional(),
})
export type NcRuleActions = z.infer<typeof NcRuleActionsSchema>

/**
 * "This rule applies only while `deviceId` is in one of `states`."
 *
 * The states are the DEVICE's own vocabulary — `AlarmState` for a panel,
 * `on`/`off` for a switch — not a normalised set, because normalising would
 * make the condition lie about devices whose states have no equivalent.
 *
 * An unreadable state does NOT match: see the engine's fail-closed gate. A
 * condition that fired on "I could not read it" would be worse than no gate.
 */
export const NcDeviceStateConditionSchema = z.object({
  deviceId: z.number().int(),
  /** Any of these matches. */
  states: z.array(z.string().min(1)).min(1),
})
export type NcDeviceStateCondition = z.infer<typeof NcDeviceStateConditionSchema>

/**
 * "This rule applies only while scene `sceneId` is `matched` / `diverged`."
 *
 * A GATE, not a trigger. `occupancy` and `audio` each DISCRIMINATE their rule —
 * carrying one makes the rule fire on that subject and nothing else. Scene is
 * the other shape entirely, the `deviceState` shape: it narrows a rule that
 * already has a trigger ("tell me about a person at the front door, but only
 * while the bin is still out"). That is why it composes with every delivery
 * instead of owning one, and why no new `NcDelivery` member and no new subject
 * kind exist for it — see D159.
 *
 * ── Identity ───────────────────────────────────────────────────────────────
 * `sceneId` is `SceneMonitor.id`, a `randomUUID()` minted by `createScene` —
 * globally unique, so it needs no device to disambiguate it. `deviceId` is
 * carried as a HINT for the editor and for the log line, never as part of the
 * lookup key: a rule whose hint drifted must still gate correctly.
 *
 * ── Which boolean ──────────────────────────────────────────────────────────
 * `latched` ABSENT means "whatever the scene itself says" — `SceneMonitor.emit`
 * already declares which boolean drives notification rules, and a second knob
 * that could disagree with it is exactly the D62 failure. Set it only to
 * override one rule against the scene's own default.
 *
 *  - LIVE reading (`emit`/`latched` resolve to live): passes iff
 *    `verdict === requiredState`. `unknown` — no reference for this light, view
 *    shifted, no snapshot — passes NEITHER. A scene that cannot judge is not
 *    evidence, in either direction.
 *  - LATCHED reading: passes iff `latched === (requiredState === 'diverged')`.
 *    The latch is a durable fact about the past ("it has diverged since I armed
 *    it"), so a camera that has gone dark does not clear it — that is the whole
 *    reason the operator asked for a latch.
 *
 * The gate reads an in-memory mirror (`NcSceneStateCache`) refreshed OFF the
 * event path, never the cap: D49. A mirror that has never loaded, or a scene it
 * does not carry, reads absent and the rule does NOT fire — fail closed, and
 * said out loud in the log rather than dropped in silence.
 */
export const NcSceneConditionSchema = z.object({
  /** `SceneMonitor.id` — the uuid the cap mints. The whole lookup key. */
  sceneId: z.string().min(1),
  /** The camera the scene lives on. A hint for the editor and the log line. */
  deviceId: z.number().int().optional(),
  /** The state the scene must be in for the rule to fire. */
  requiredState: z.enum(['matched', 'diverged']),
  /**
   * Read the LATCH (`true`) or the LIVE verdict (`false`). Absent = follow the
   * scene's own `emit` field, which is the only place that decision belongs.
   */
  latched: z.boolean().optional(),
})
export type NcSceneCondition = z.infer<typeof NcSceneConditionSchema>

/**
 * "This rule applies only while a device's NUMBER compares true" — the rain
 * rate above a floor, a temperature outside a band (planning#1145 slice 6).
 *
 * A GATE like `deviceState`, a sibling of it rather than a variant, because the
 * code that reads `deviceState.states` (arm guard, mode coverage, prune,
 * simulate) assumes a word list and a rule may carry both gates at once.
 *
 * The address is the automation vocabulary's own (`DeviceIsLeafSchema`:
 * `deviceId`, `cap`, `fieldPath`, `unit`), the comparators are
 * `BecomesOperatorSchema` minus equality (a measurement is never "equal").
 * `value` is in the field's BASE unit (D944); `unit` is what the person picked,
 * display only.
 *
 * Read by `readingGateOf` (`notification/device-reading-gate.ts`): a missing,
 * null or non-numeric field, or a slice older than `NC_READING_STALE_MS`, is
 * UNREADABLE — and an unreadable gate never matches (D393, D49).
 */
export const NcDeviceReadingOperatorSchema = BecomesOperatorSchema.exclude(['eq', 'ne'])
export type NcDeviceReadingOperator = z.infer<typeof NcDeviceReadingOperatorSchema>

export const NcDeviceReadingConditionSchema = DeviceIsLeafSchema.pick({
  deviceId: true,
  cap: true,
  fieldPath: true,
  unit: true,
})
  .extend({
    operator: NcDeviceReadingOperatorSchema,
    /** A number, or `[low, high]` for `between` / `outside`. */
    value: z.union([z.number(), z.tuple([z.number(), z.number()])]),
  })
  .superRefine((condition, ctx) => {
    const range = condition.operator === 'between' || condition.operator === 'outside'
    if (range !== Array.isArray(condition.value)) {
      ctx.addIssue({
        code: 'custom',
        path: ['value'],
        message: range
          ? 'a range operator needs [low, high]'
          : 'a threshold operator needs a number',
      })
    }
  })
export type NcDeviceReadingCondition = z.infer<typeof NcDeviceReadingConditionSchema>

/** What a rule does while its service value is not known: send all the same, or stay silent. */
export const NcWhenUnknownSchema = z.enum(['notify', 'skip'])
export type NcWhenUnknown = z.infer<typeof NcWhenUnknownSchema>

/** The choice of a rule that names none: a forecast nobody could read must not hide an event. */
export const NC_WHEN_UNKNOWN_DEFAULT: NcWhenUnknown = 'notify'

/**
 * "This rule applies only while a SERVICE says so": rain is expected, a calendar has an event now
 * (planning#1662, D1301). A gate, sibling of `deviceReading`. The value is read through the
 * `services` door as the rule's owner: a rule with no owner reads the house's items alone.
 *
 * Unlike the other gates, "not known" is not always a refusal: `whenUnknown` says what the rule
 * does then. The hub writes it on every save; absent reads as {@link NC_WHEN_UNKNOWN_DEFAULT}.
 * `value` is in the value's base unit, `unit` is display only.
 */
export const NcServiceValueConditionSchema = z.object({
  ref: ServiceValueRefSchema,
  operator: AutomationConditionOperatorSchema,
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.union([z.string(), z.number()]))]),
  unit: z.string().min(1).optional(),
  whenUnknown: NcWhenUnknownSchema.optional(),
})
export type NcServiceValueCondition = z.infer<typeof NcServiceValueConditionSchema>

export const NcConditionsSchema = z.object({
  /** Gate on ANOTHER device's current state (the alarm armed, a switch on). */
  deviceState: NcDeviceStateConditionSchema.optional(),
  /**
   * Gate on ANOTHER device's NUMBER — "only while it is raining" (the station's
   * rain rate above a floor). A sibling of {@link deviceState}, so a rule may
   * carry both. See {@link NcDeviceReadingCondition}.
   */
  deviceReading: NcDeviceReadingConditionSchema.optional(),
  /** Gate on a value of a service: see {@link NcServiceValueCondition}. */
  serviceValue: NcServiceValueConditionSchema.optional(),
  /**
   * Gate on a SCENE's state — "only while the bin is still out". Composes with
   * every trigger (detection, occupancy, audio, sensor, package, track-end);
   * unlike `occupancy`/`audio` it discriminates nothing. See
   * {@link NcSceneCondition} and D159.
   */
  scene: NcSceneConditionSchema.optional(),
  /** Device scope — absent = all devices. */
  devices: z.array(z.number()).optional(),
  /**
   * Device EXCLUSION (D641) — "every device except these". Judged on the SAME
   * subject ids {@link devices} is judged on (the camera, the sensor that
   * fired, a linked set's sensor and row cameras), so a sensor fanned out per
   * linked camera is excluded exactly where an include would have tested it.
   * `min(1)`: an empty exclusion excludes nothing and is written as absent.
   *
   * Not for `system-event` rules — those carry their own
   * `systemEvent.excludeDeviceIds` (D636), and the hub refuses this key there.
   * Editors present the two lists as ONE field (All | Only these | All except
   * these); the engine evaluates each independently, so a legacy rule
   * carrying both still means "these, minus those".
   */
  devicesExclude: z.array(z.number()).min(1).optional(),
  /** Detector class names (any overlap with the record's class set). */
  classes: z.array(z.string().min(1)).optional(),
  /** Veto classes — any overlap fails the rule. */
  classesExclude: z.array(z.string().min(1)).optional(),
  /** Minimum detection confidence 0–1 (fails when the record has none). */
  minConfidence: z.number().min(0).max(1).optional(),
  /** Admin zone membership over event `zones` / track `zonesVisited`. */
  zones: NcZoneConditionSchema.optional(),
  /** Veto zones — any hit fails the rule. */
  zonesExclude: z.array(z.string().min(1)).optional(),
  /**
   * Zone-crossing direction. IMMEDIATE only — a crossing is a per-event fact
   * and a closed track carries none, so a `track-end` rule asking for one
   * fails closed (use `zones`, which tests `zonesVisited`). ABSENT = `enter`,
   * which is exactly today's behaviour. See {@link NcCrossingSchema}.
   */
  crossing: NcCrossingSchema.optional(),
  /**
   * Exact (case-insensitive) match on the record's collapsed `label`
   * (identity name / plate text / subclass).
   */
  labelEquals: z.array(z.string().min(1)).optional(),
  /**
   * KNOWN FACES — the rule's identity scope, and the switch that says the rule
   * is about recognised people at all.
   *
   * Three states, and the empty one is the point:
   *
   * | value | meaning |
   * | --- | --- |
   * | absent | the rule does not care who it is; an unrecognised person matches |
   * | `[]` | **only known faces** — any identity in the gallery, nobody in particular |
   * | a list | only these identities |
   *
   * `[]` is the repo-wide "no selection = no narrowing" reading (an absent
   * `devices` list is every device), applied one level down: the operator has
   * turned the face scope ON and narrowed it to nothing, which is every known
   * face. No second field states the same thing — a switch that can disagree
   * with the list under it is worse than no switch (D62).
   *
   * MEMBERS ARE FACE-GALLERY `Identity.id`s (uuid), not display names. A name is
   * renameable, and a rule authored on "Alice" went silently dark the moment
   * the operator fixed the spelling. The id reaches the record on
   * `LabelAttribution.identityId`; the name is what the editor shows and what
   * `{{label}}` renders.
   *
   * Rules written before this carry NAMES, and are resolved to ids lazily at
   * load (`NcRuleStore.load`) against the live gallery — a name nothing answers
   * for is left as it stands and reported, never dropped. The engine also
   * accepts a display-name hit as a compatibility leg, so a rule whose
   * migration could not resolve keeps matching exactly what it matched before.
   */
  identities: z.array(z.string().min(1)).optional(),
  /**
   * KNOWN PLATES / VEHICLES — the plate mirror of {@link identities}, including
   * the empty-list reading: `values: []` is "any plate the OCR could read",
   * a non-empty list is those plates (fuzzily). See {@link NcPlateMatcherSchema}.
   */
  plates: NcPlateMatcherSchema.optional(),
  /**
   * Identity EXCLUDE — mirror of {@link identities} with `notIn` semantics, and
   * the same id members and the same lazy name→id migration. A record with NO
   * identity passes (nothing to exclude), unlike the include variant which
   * fails on an unrecognised subject. An EMPTY list excludes nobody.
   */
  identitiesExclude: z.array(z.string().min(1)).optional(),
  /**
   * Minimum server-computed key-event importance in [0,1] (`Track.importance`).
   * TRACK-END only: importance is scored at track close, so it does not exist
   * at immediate / object-event evaluation time (see catalog `appliesTo`). At
   * close the value is threaded via the close-time info (the `Track` clone is
   * captured before the DB row is updated, so it would otherwise read stale).
   * Fails when the record carries no importance (never guess quality — the
   * `minConfidence` precedent). MVP cut: a single scalar threshold.
   */
  minImportance: z.number().min(0).max(1).optional(),
  /**
   * Minimum track dwell in SECONDS — `(lastSeen − firstSeen) / 1000`.
   * TRACK-END only: an `immediate` / object-event subject has no closed
   * lifespan, so a dwell condition never matches immediate delivery
   * (documented choice — the object-event record carries no `firstSeen`,
   * so dwell cannot be computed from what the subject actually carries).
   */
  minDwellSeconds: z.number().min(0).optional(),
  /**
   * Detection provenance filter. `any` (default / absent) matches every
   * source; otherwise the subject's source must equal it. Legacy records
   * with no stamped source are treated as `pipeline`. The union spans both
   * record kinds — object events carry `pipeline` | `onboard`, synthetic
   * tracks carry `sensor` (a linked device) or `audio` (a D62 audio marker).
   */
  source: z.enum(['pipeline', 'onboard', 'sensor', 'audio', 'any']).optional(),
  /**
   * Minimum identity / plate MATCH confidence in [0,1] — DISTINCT from the
   * detector `minConfidence` (that gates the object-detection score; this
   * gates the recognition/OCR match score). Fails when the subject carries
   * no label-match confidence (never guess). TRACK-END only: the confidence
   * lives on the recognition result and reaches the subject at track close.
   *
   * What it measures precisely (plumbed at track close — the closer threads
   * the value into `NcTrackClosedInfo.labelConfidence`, the same seam as
   * `importance`): the BEST recognition match confidence observed for the
   * label the track carries at close — for a face, the peak cosine similarity
   * of the ASSIGNED identity (`FaceMatch.score`, reset on an identity switch);
   * for a plate, the peak OCR read score of the best-held plate
   * (`plateText.confidence`). When BOTH a face and a plate were recognized on
   * one track the higher of the two is used. A track that ended with no
   * confident identity/plate match carries no value, so the condition fails
   * closed for it (an un-recognized subject).
   */
  minLabelConfidence: z.number().min(0).max(1).optional(),
  /**
   * DEVICE-EVENT only. Raw device event-type tokens (`EventFire.eventType`,
   * e.g. a doorbell `press` / `press_long`) — matched case-insensitively
   * against the token carried on the device-event subject (extracted from the
   * event-emitter runtime slice's `lastEvent.eventType`). Fails when the
   * subject carries no token. Doorbell-pulse / passive-sensor kinds emit no
   * eventType, so gate those with {@link sensorKinds} instead.
   */
  eventTypeTokens: z.array(z.string().min(1)).optional(),
  /**
   * DEVICE-EVENT only. Sensor/control taxonomy kinds (e.g. `doorbell`,
   * `contact`, `button`, `device-event`) — matched against the persisted
   * `SensorEvent.kind` (see `sensor-event-kinds.ts`). Membership is OR.
   */
  sensorKinds: z.array(z.string().min(1)).optional(),
  /**
   * DEVICE-EVENT only (D640). Fire on one edge of a boolean sensor, or only when a lock
   * opens / only when it locks (planning#1683) —
   * {@link NcSensorTransitionSchema}. Which field of the slice means "raised"
   * is `@dominevo/types` → `notification/sensor-raised.ts`. A reading the
   * engine cannot place (a kind with no raise, an unreadable slice) PASSES:
   * the condition fails open towards notifying, never towards silence. A LOCK is the
   * exception: a word that is neither (moving, jammed, unreadable) and the second edge of
   * one opening are refused, so "opened" is never said of a door that did not open. Editors
   * offer it only when every chosen {@link sensorKinds} member has a raise
   * (`sensorTransitionOffered`), and the hub refuses it on any other delivery.
   */
  sensorTransition: NcSensorTransitionSchema.optional(),
  /**
   * DEVICE-EVENT only (planning#1224). A per-rule floor for a finished appliance cycle — a run
   * shorter than `minDurationSec` or using less than `minEnergyKwh` is not announced (and the drop
   * is logged). Judged on the closed run's own facts, ON TOP of the global floors; an unknown
   * duration or energy (`null`, D393) never suppresses.
   */
  applianceCycle: NcApplianceCycleFloorSchema.optional(),
  /**
   * DEVICE-EVENT only, with the `lock` sensor kind (planning#1234). Fire only when the lock says
   * one of these users operated it (OR). It FAILS CLOSED: an operation the lock did not attribute
   * (nobody named, a stale report) never matches - "only Alice" must not become "anyone". Offered
   * only when `sensorKinds` includes `lock`.
   */
  lockUsers: z.array(NcLockUserMatchSchema).min(1).optional(),
  /**
   * DEVICE-EVENT only, with the `lock` sensor kind (planning#1234). Fire only for these ways of
   * operating the lock (keypad, fingerprint, app...). An operation with no named principal reads
   * as `unknown`, so `['unknown']` selects exactly the unattributed ones.
   */
  lockMethods: z.array(DevicePrincipalMethodSchema).min(1).optional(),
  /**
   * DEVICE-EVENT only (planning#1145). Fire when a sensor has STAYED in one
   * state for {@link NcSensorDwellSchema} — not on the edge. See the schema.
   */
  sensorDwell: NcSensorDwellSchema.optional(),
  /**
   * PACKAGE-EVENT only. Which package phase fires the rule — `delivered`
   * (a parked parcel appeared), `picked-up` (it departed), or `both`. Fails
   * when the subject's phase does not match (a subject always carries a phase
   * on the package-event trigger).
   */
  packagePhase: z.enum(['delivered', 'picked-up', 'both']).optional(),
  /** Infrastructure/liveness/update event matcher (`system-event` delivery). */
  systemEvent: NcSystemEventConditionSchema.optional(),
  /**
   * PERSONAL-RULE custom zones (viewer-drawn). Inline normalized polygons
   * (MaskShape vocabulary). A record passes when its bbox overlaps ANY
   * listed polygon (ZoneEngine membership semantics). Evaluated only when
   * the subject carries a bbox; absent bbox ⇒ the condition FAILS.
   */
  customZones: z.array(MaskPolygonShapeSchema).optional(),
  /**
   * DEVICE-EVENT only. ZoneAnalytics occupancy edge — fires when a device's
   * (optionally zone/class-scoped) occupancy count crosses the configured
   * threshold and holds for `sustainSeconds`. Fail-closed on missing
   * substrate (no snapshot / missing zone). See {@link NcOccupancyCondition}.
   */
  occupancy: NcOccupancyConditionSchema.optional(),
  /**
   * IMMEDIATE only. Sustained-sound matcher — `hitPercent` of the samples in a
   * `samplingSeconds` window clear the optional `dbThreshold` and carry one of
   * the optional `labels`. Fail-closed on missing substrate (no audio samples,
   * a window that is not full yet, neither filter given). See
   * {@link NcAudioCondition}.
   *
   * Presence of this key is what makes a rule an AUDIO rule: the engine fires
   * it ONLY on a confirmed audio window, and a rule carrying it never fires on
   * a detection, a track or a device event (the same fail-closed pairing
   * `occupancy` has with the `device-event` trigger). That is how audio labels
   * leave `classes`: an audio rule names its sounds HERE, and the legacy path
   * (an `immediate` rule naming an `audio-*` class, one notification per
   * classified sample) stays exactly as it was for rules that already use it.
   *
   * In {@link NC_CONDITION_CATALOG} since P2, and the ORDER it got there is the
   * rule rather than an accident: the viewer mirrors the descriptor enums BY
   * HAND (`viewer/src/data/notification-center.ts`, guarded by
   * `scripts/check-viewer-condition-mirror.ts`) and its rule editor strips the
   * condition fields it does not know when a rule is saved from the phone.
   * Publishing an editor for a condition the app cannot round-trip is how an
   * operator loses a rule's conditions by opening it — so the viewer mirror
   * (P3, shipped) went FIRST, and the descriptor an editor renders from
   * follows here.
   */
  audio: NcAudioConditionSchema.optional(),
})
export type NcConditions = z.infer<typeof NcConditionsSchema>

/** One delivery target: a `notification-output` Target ref + passthrough params. */
export const NcRuleTargetSchema = z.object({
  /** `notification-output` Target id. */
  targetId: z.string().min(1),
  /**
   * Per-backend passthrough. Recognized keys are mapped onto the canonical
   * Notification (`priority`, `level`, `sound`, `clickUrl`, `ttl`); the
   * degrade engine drops what the backend can't render.
   */
  params: z.record(z.string(), z.unknown()).optional(),
})
export type NcRuleTarget = z.infer<typeof NcRuleTargetSchema>

/**
 * One target's own settings on a rule (#487) — everything about THAT target.
 *
 * Every key is optional and ABSENT means "the rule's own value": the rule's
 * texts, priority and schedule are the defaults every target inherits, so a
 * rule saved before this field reads exactly as it did, with no migration.
 *
 *  - `template` — the target's own title / body, the same `{{var}}` template
 *    the rule's texts use. A field the target's kind does not deliver (#483,
 *    `deliverableFields`) is never written by an editor and dropped at send.
 *  - `schedule` — deliver to this target only inside these windows. A target
 *    outside its window gets no outbox row and the skip is logged; the other
 *    targets of the same fire still deliver.
 *  - `priority` — this target's canonical ordinal (1..5). An editor offers the
 *    kind's DECLARED levels (`caps.levels`), each with its own ordinal.
 *  - `attachment` — which of the pictures the rule produced this target
 *    receives: `none`, `image`, `clip` (video) or `gif`. It narrows, never adds:
 *    the rule's media policy decides what exists (#487, operator 2026-11-10).
 *  - `actions: false` — this target gets no action buttons.
 *  - `opensOn` — what the opened notification shows first for this target; `null` = its first
 *    attachment, although the rule says something (planning#1715).
 *
 * The same settings apply to EVERY delivery a rule makes — an event, a
 * summary, a timelapse, a calendar digest (D1032).
 *
 * The notifier's own declared knobs (D938 `deliveryParams`: sound, critical,
 * volume…) stay where they already live per target: the rule target's
 * `params`. One store per fact.
 */
/**
 * The longest title a rule (or one of its targets) may carry. Also the cut a
 * title-only target's body falls back to when its rendered title is empty
 * (D1030).
 */
export const NC_TEMPLATE_TITLE_MAX_CHARS = 500

/** Which picture kind one target receives (#487). */
export const NcTargetAttachmentSchema = z.enum(['none', 'image', 'clip', 'gif'])
export type NcTargetAttachment = z.infer<typeof NcTargetAttachmentSchema>

export const NcTargetOverrideSchema = z.object({
  template: z
    .object({
      title: z.string().max(NC_TEMPLATE_TITLE_MAX_CHARS).optional(),
      body: z.string().max(2000).optional(),
    })
    .optional(),
  schedule: NcScheduleSchema.optional(),
  priority: z.number().int().min(1).max(5).optional(),
  attachment: NcTargetAttachmentSchema.optional(),
  /** `false` = no buttons for this target; `true` is the same as absent. */
  actions: z.boolean().optional(),
  /**
   * The correction tools of a detection notification (planning#1499). `true` = this target also gets
   * the debug still, the scene with every box, the camera's zones and the subject's path: second,
   * after the rule's own picture, where the notifier takes several, else in its place. An app target
   * gets a review set it draws and answers box by box instead. `false` is the same as absent.
   * A group's flag sits on the group's own target id.
   */
  debugTools: z.boolean().optional(),
  /**
   * What the opened notification shows first on this target. Absent = what the rule says; `null` =
   * its first attachment, as when nobody chose. `debug` needs `debugTools` on the same target.
   */
  opensOn: TargetOpensOnSchema,
})
export type NcTargetOverride = z.infer<typeof NcTargetOverrideSchema>

/** Per-target settings keyed by target id (#487). */
export const NcTargetOverridesSchema = z.record(z.string(), NcTargetOverrideSchema)
export type NcTargetOverrides = z.infer<typeof NcTargetOverridesSchema>

/**
 * The same map as a STORED rule is read: an `opensOn` this version does not know is no choice, so
 * one word written by a later version never costs the whole rule.
 */
export const StoredNcTargetOverridesSchema = z.record(
  z.string(),
  NcTargetOverrideSchema.extend({ opensOn: StoredTargetOpensOnSchema }),
)

/**
 * WHAT THE NOTIFICATION'S PICTURE IS (D897, D1249) — the ONE picture choice of a rule.
 *
 * Every mode is rendered once, at send time, from the same CLEAN source frame of
 * the trigger moment (keyFrame → sceneFrame → lastSceneFrame, narrowed to the
 * trigger instant and to the zone that fired the rule):
 *  - `clean` — the whole scene. The DEFAULT of a rule that stores no choice.
 *  - `crop`  — the subject cut out of that frame around its box at that instant.
 *  - `none`  — no picture.
 *
 * Nothing is drawn on a rule's picture: boxes, zones and the subject's path live
 * in the debug tools (`NcTargetOverride.debugTools`). A `crop` that cannot be
 * honoured (no box at that instant, a photograph with no tracked subject) ships
 * `clean` and names the reason in the log, per camera.
 */
export const NcMediaImageSchema = z.enum(['clean', 'crop', 'none'])
export type NcMediaImage = z.infer<typeof NcMediaImageSchema>

/** Retired picture values an app older than D1249 still sends, and what each is saved as. */
const RETIRED_MEDIA_IMAGES: ReadonlyMap<string, NcMediaImage> = new Map([['scene-boxes', 'clean']])

/**
 * The ONE boundary for a sender that predates D1249: its `scene-boxes` is saved
 * as `clean` instead of failing the whole save. The drawing flags it may send
 * beside it (`showTriggerZone`, `showSubjectPath`) are unknown keys, and the
 * object schema drops them. The parameter names the CURRENT modes so a retired
 * one never appears in a client's input type.
 */
const NcMediaImageInputSchema = z.preprocess(
  (value: NcMediaImage) => RETIRED_MEDIA_IMAGES.get(value) ?? value,
  NcMediaImageSchema,
)

/**
 * How a SENSOR notification shows the cameras that link the sensor.
 *
 * `mosaic` — one image composed of every linked camera's photograph, taken at
 * the trigger. `each` — one image per camera where the recipient's kind has room
 * for all of them; any other recipient gets the mosaic (D1321). Either way ONE
 * notification per event. Absent = the cluster default (`linkedCamerasDefault`,
 * `each` unless changed), read by the Notification Center when it sends and
 * deliberately NOT a Zod default (see NcRulePatchSchema: a default
 * materialises on every partial patch). Meaningless for a rule whose subject is not a sensor, and a
 * sensor linked to one camera ships that camera's plain snapshot either way.
 */
export const NcLinkedCameraModeSchema = z.enum(['mosaic', 'each'])
export type NcLinkedCameraMode = z.infer<typeof NcLinkedCameraModeSchema>

/**
 * The PRIMARY camera a rule chose for one device linked to several (D1321): it leads the
 * pictures, and the live view, the controls and what the notification opens on are about it.
 *
 * A list of pairs, not a record keyed by device: a JSON key is a string, and every other device
 * reference of a rule is a number the prune and the repoint walk as one.
 */
export const NcPrimaryCameraSchema = z.object({
  /** The device the rule hears: the sensor, the lock, the button. */
  deviceId: z.number().int().positive(),
  /** One of the cameras linked to it. */
  cameraId: z.number().int().positive(),
})
export type NcPrimaryCamera = z.infer<typeof NcPrimaryCameraSchema>

/** Bound on {@link NcMediaPolicySchema}'s `primaryCameras`: one entry per device a rule hears. */
export const NC_PRIMARY_CAMERAS_MAX = 200

/**
 * The clip window a rule gets when it stores no `clipPreRollSec` /
 * `clipPostRollSec` (D654): 4 s before the moment, 6 s after.
 *
 * THE one owner. The Notification Center resolves an absent roll to these at
 * dispatch and sizes the broker's clip ring from them (`clip-retention-ask`).
 * The admin editor does not author the roll; the phone's rule editor shows
 * these and stores a value equal to them as absent, so it must read them from
 * here. A copy of its own (3 / 7, until planning#1579) showed one clip while the
 * hub cut another, and dropped a typed 3, which the hub then read as 4.
 *
 * A product decision of the notification, not the broker's history window
 * (D381/D382): the clip is cut from the broker's per-camera clip ring, which
 * the rules size, not from a pre-roll dial.
 */
export const NC_CLIP_PRE_ROLL_DEFAULT_SEC = 4
export const NC_CLIP_POST_ROLL_DEFAULT_SEC = 6

/** Why a notification that asked for a live view went without one. Closed. */
export const NcLiveOmittedReasonSchema = z.enum([
  'kind-not-supported',
  'no-owner',
  'no-public-endpoint',
  'not-https',
  'mint-failed',
  'member-missing',
  'member-disabled',
  'member-lookup-failed',
  /** The recipient may see none of the cameras the live view would be of. */
  'no-camera-access',
  /** The subject is a device that is no camera and links none: there is no live view of it. */
  'no-camera',
])
export type NcLiveOmittedReason = z.infer<typeof NcLiveOmittedReasonSchema>

/** How a notification's live view is carried (planning#1359). Absent on a rule = `webrtc`. */
export const NcLiveTransportSchema = z.enum(['webrtc', 'hls'])
export type NcLiveTransport = z.infer<typeof NcLiveTransportSchema>

export const NcMediaPolicySchema = z.object({
  /**
   * The picture — see {@link NcMediaImageSchema}. Absent = `clean`, whatever the
   * rule's kind (`resolveNcMediaImage`): resolved at use, never written back.
   */
  image: NcMediaImageInputSchema.optional(),
  /**
   * Also attach a short GIF cut from the stream broker's clip ring around the
   * event — NOT from the recording, so the camera does not have to be
   * recording, and the window sits AROUND the moment instead of a segment
   * behind it. Fail-closed: a window the ring does not cover contributes no
   * gif, never a failed notification.
   */
  gif: z.boolean().optional(),
  /**
   * Also attach a short MP4 CLIP of the same cut. Same source and the same
   * fail-closed rule as `gif`. Prefer it where the backend takes video
   * (telegram, discord, zentik, webhook); backends that do not are handled by
   * the degrade engine, which drops the video and keeps the still.
   */
  clip: z.boolean().optional(),
  /**
   * Also attach the AUDIO of the event (planning#1172): an `audio/mp4` cut from
   * the same window as the clip, from the broker's raw-audio ring. Fail-closed:
   * a camera with no audio track, a muted audio plane or an expired ring ships
   * without it and the attempt records the reason. Sent only to targets that
   * declare the `audio` attachment; absent = off.
   */
  audio: z.boolean().optional(),
  /**
   * Also give the recipient a LIVE view of the camera (planning#971): a one-shot
   * exchange link a notification extension turns into a watch-only page. Sent
   * only to a target kind that declares `live-grant`, with an owner, over an
   * https public endpoint; otherwise the notification goes without it and the
   * attempt records why (`liveOmitted`).
   */
  live: z.boolean().optional(),
  /**
   * How the live view above is carried (planning#1359). `webrtc` is the embed page the push has
   * always opened; `hls` asks the phone for an LL-HLS stream from the hub's broker. Absent =
   * `webrtc`. Only meaningful with `live`. A refused HLS session falls back to the WebRTC embed,
   * which the exchange answer always keeps (`embedUrl`).
   */
  liveTransport: NcLiveTransportSchema.optional(),
  /**
   * The stream profile an HLS live view is cut from. Absent = `LIVE_HLS_DEFAULT_PROFILE`
   * (`low`, what the live embed resolves to on a phone). Ignored for `webrtc`.
   */
  liveProfile: CamProfileSchema.optional(),
  /**
   * Also give the recipient the camera's LINKED DEVICES (its camera controls) in the
   * notification view: a `controls/<dlv>` reference the app exchanges for a
   * controls-only pass, good for the delivery's 24 h lifetime. Independent of `live`. Sent
   * only to a target kind that declares `controls-grant`, with an owner. Absent = ON.
   */
  devices: z.boolean().optional(),
  /**
   * Seconds of footage BEFORE / AFTER the event instant. Absent =
   * {@link NC_CLIP_PRE_ROLL_DEFAULT_SEC} / {@link NC_CLIP_POST_ROLL_DEFAULT_SEC}
   * (4 / 6), resolved by the Notification Center at dispatch — deliberately not
   * a Zod default, so a rule that never chose keeps following the hub's.
   */
  clipPreRollSec: z.number().int().min(0).max(30).optional(),
  clipPostRollSec: z.number().int().min(0).max(30).optional(),
  /**
   * Playback rate of the attached gif / clip. Absent = 2x.
   *
   * A notification clip is GLANCED at on a lock screen, not watched: at real
   * time an eight-second passage is eight seconds of the recipient's attention
   * and twice the bytes. 1 is real time for the operator who wants it.
   */
  clipSpeed: z.number().min(1).max(8).optional(),
  /**
   * Which stream profile the footage is cut from. Absent = the CHEAPEST
   * assigned profile: a notification is watched on a phone, so the 4K
   * rendition would burn CPU to produce a file the client downscales anyway.
   * A profile that is not assigned falls back to the cheapest, and the render
   * reports which one actually ran.
   */
  profile: CamProfileSchema.optional(),
  /** See {@link NcLinkedCameraModeSchema}. */
  linkedCameras: NcLinkedCameraModeSchema.optional(),
  /**
   * Sensor rules only: the primary camera per device, see {@link NcPrimaryCameraSchema}. A device
   * without an entry leads with its first linked camera. A camera that is no longer linked is
   * ignored and named in the log.
   *
   * The primary camera also decides who is notified: the people the rule names (`targetUsers`)
   * receive it when they may see that camera, as with the first linked camera of a device without
   * an entry.
   *
   * On an update, `media` WITHOUT this key keeps the stored choices (a client that does not know
   * the field must not erase them); an empty list clears them.
   */
  primaryCameras: z.array(NcPrimaryCameraSchema).max(NC_PRIMARY_CAMERAS_MAX).optional(),
  /**
   * Sensor rules only: may this rule wake a SLEEPING battery camera to take
   * the linked still it attaches (D998)? Absent means yes, an explicit `false`
   * opts out. Deliberately not a Zod default: a rule that never chose keeps
   * following the hub's. One bounded wake per event; nothing is attached later.
   */
  wakeSleepingCamera: z.boolean().optional(),
})
export type NcMediaPolicy = z.infer<typeof NcMediaPolicySchema>

/**
 * Cooldown GRANULARITY over the subject's class — how much a fired
 * notification suppresses.
 *  - `per-class` (default, and the absent value since 2026-10-01 — D36) — an
 *    independent window per detected class: cat→dog fires at once, cat→cat
 *    still waits.
 *  - `shared` — one window for the whole rule/scope: a cat silences the next
 *    dog for `cooldownSec`. Only written when an operator picks it; it is no
 *    longer what an unset rule means.
 *
 * AUDIO subjects are ALWAYS per-class regardless of this setting: a scream
 * must not be swallowed by a bark's window (the precedent this generalizes —
 * see `cooldownKey` in the rule engine).
 */
export const NcThrottleGranularitySchema = z.enum(['shared', 'per-class'])
export type NcThrottleGranularity = z.infer<typeof NcThrottleGranularitySchema>

/** Throttle — cooldown survives restarts (rebuilt from the outbox on boot). */
export const NcThrottleSchema = z.object({
  cooldownSec: z.number().int().min(0).max(86_400).default(60),
  /** `rule` = one shared cooldown; `rule-device` = per-camera cooldown. */
  scope: z.enum(['rule', 'rule-device']).default('rule-device'),
  /**
   * Class granularity of the cooldown key. Optional rather than defaulted:
   * a Zod default does NOT run on the addon→addon cap path, so a persisted
   * rule authored before this field simply carries none. The engine used to
   * read absent as `shared` (D36); since 2026-10-01 it reads absent as
   * `per-class` — the operator's default — and only an explicit `shared`
   * still means `shared`. See `cooldownKey` / `keysPerClass` in the rule
   * engine, and D36's dated note.
   */
  granularity: NcThrottleGranularitySchema.optional(),
})
export type NcThrottle = z.infer<typeof NcThrottleSchema>

/**
 * REPLACES — one rule covers others (planning#1481). The link lives on the WINNING rule: a
 * person walks to the door and rings, the doorbell rule names the person rule, and only the
 * doorbell arrives.
 *
 * A match of a covered rule on a camera the winning rule also covers is held up to `waitSec`;
 * a winning delivery to the SAME recipient in that time, or in the `silenceSec` before it,
 * covers it. Judged per recipient on what was really delivered: a winner that was disabled,
 * snoozed, throttled, refused or failed covers nothing. `.optional()` and never defaulted
 * (absent = today's behaviour; a Zod default does not run on the addon cap path), so the two
 * times carry their defaults in the schema only when a block is sent.
 */
export const NC_REPLACES_MAX_RULES = 20
export const NC_REPLACES_WAIT_DEFAULT_SEC = 10
export const NC_REPLACES_WAIT_MIN_SEC = 1
export const NC_REPLACES_WAIT_MAX_SEC = 120
export const NC_REPLACES_SILENCE_DEFAULT_SEC = 60
export const NC_REPLACES_SILENCE_MAX_SEC = 3600
export const NcReplacesSchema = z.object({
  /** The rules this one covers. Never itself, never a loop; an unknown id is refused at save. */
  ruleIds: z.array(z.string().min(1)).min(1).max(NC_REPLACES_MAX_RULES),
  /** How long a covered match waits for this rule to fire. Absent = the default. */
  waitSec: z.number().int().min(NC_REPLACES_WAIT_MIN_SEC).max(NC_REPLACES_WAIT_MAX_SEC).optional(),
  /** After this rule fired, covered matches on that camera are not sent for this long. */
  silenceSec: z.number().int().min(0).max(NC_REPLACES_SILENCE_MAX_SEC).optional(),
})
export type NcReplaces = z.infer<typeof NcReplacesSchema>
export function replacesWaitSec(replaces: Pick<NcReplaces, 'waitSec'>): number {
  return replaces.waitSec ?? NC_REPLACES_WAIT_DEFAULT_SEC
}
export function replacesSilenceSec(replaces: Pick<NcReplaces, 'silenceSec'>): number {
  return replaces.silenceSec ?? NC_REPLACES_SILENCE_DEFAULT_SEC
}

/**
 * How long the confirm gate may hold ONE notification, and how big the picture
 * it judges may be.
 *
 * The clamp is the product decision, not a coincidence of the model: p50 was
 * 4.9 s warm and 15.3 s cold against qwen3-vl-8b, and a notification that
 * arrives after the visitor has gone is not a notification. 448 px was enough
 * to score 16/16 on the operator's parking scenario — bigger costs latency and
 * tokens for pixels the model pools away.
 */
export const NC_CONFIRM_MIN_TIMEOUT_MS = 1_000
export const NC_CONFIRM_MAX_TIMEOUT_MS = 20_000
export const NC_CONFIRM_DEFAULT_TIMEOUT_MS = 8_000
export const NC_CONFIRM_DEFAULT_MAX_IMAGE_PX = 448

/** Comparison the model's COUNT must satisfy for the notification to fire. */
export const NcConfirmExpectSchema = z.object({
  op: z.enum(['>=', '>', '<=', '<', '==']),
  count: z.number().int().min(0).max(1_000),
})
export type NcConfirmExpect = z.infer<typeof NcConfirmExpectSchema>

/**
 * AI CONFIRM — a vision model looks at the picture this notification is about
 * to ship and says whether it agrees with the rule.
 *
 * It runs AFTER the attachments resolve, deliberately: the crop JUDGED is the
 * crop SHIPPED (D52). A verdict about a different pixel rectangle than the one
 * on the operator's phone is not a verdict about this notification.
 *
 * FAIL-OPEN is the only safe default. A gate that cannot reach its model, or
 * whose model is cold, must not silence a camera — so `onTimeout: 'fire'` is
 * the default and every fail-open is COUNTED, because a gate that always fails
 * open looks in the log exactly like a gate that works.
 *
 * Every field is `.optional()` rather than relied on as a Zod default at the
 * runtime seam: a Zod default does NOT run on the addon→addon cap path (three
 * production failures in one day), so the gate reads absent as the constant
 * above rather than trusting a parse it may never have seen.
 */
export const NcConfirmSchema = z.object({
  /** Off unless asked for. An absent `confirm` and `enabled:false` are the
   *  same thing, and both mean "deliver exactly as before". */
  enabled: z.boolean().default(false),
  /** Explicit vision profile; absent = the `purpose:'vision'` cluster default. */
  profileId: z.string().optional(),
  /**
   * The operator's question, in his own words. Absent = a question derived
   * from the rule (its class and its expectation).
   *
   * NEVER composed with text READ OUT OF THE FRAME. The model reads OSD
   * banners, signage and plates as instructions if you let them reach the
   * prompt — proven live — so the authoritative contract stays in the system
   * turn and only rule-authored words land here.
   */
  prompt: z.string().max(1_000).optional(),
  /** Fire only when the model's count satisfies this. Absent = the model's
   *  own boolean verdict decides. */
  expect: NcConfirmExpectSchema.optional(),
  timeoutMs: z
    .number()
    .int()
    .min(NC_CONFIRM_MIN_TIMEOUT_MS)
    .max(NC_CONFIRM_MAX_TIMEOUT_MS)
    .default(NC_CONFIRM_DEFAULT_TIMEOUT_MS),
  /** What a timeout / unreachable model MEANS. `fire` (default) = fail-open. */
  onTimeout: z.enum(['fire', 'suppress']).default('fire'),
  /** Longest edge the judged image is downscaled to before it is sent. */
  maxImagePx: z.number().int().min(64).max(2_048).default(NC_CONFIRM_DEFAULT_MAX_IMAGE_PX),
})
export type NcConfirm = z.infer<typeof NcConfirmSchema>

/**
 * IMMEDIATE GROUPED (D692) — the window bounds. ONE owner; both editors import them.
 * MIN: below it nothing has time to be promoted, and operator decision 1 (2026-10-01) makes
 *      it the window's floor too — a window never closes earlier, so companions arriving
 *      together share one message.
 * DEFAULT: equals the tracker's face-settle cap (`FACE_SETTLE_HOLD_MS`, D683 (f)); what an
 *      editor PRE-FILLS, never what absence means (absent = plain immediate).
 * MAX: equals {@link NC_CLIP_RETENTION_MAX_SEC} — past it a gif/clip is always a recordings cut,
 *      and a lock-screen alert a minute late has lost its purpose.
 */
export const NC_GROUPING_MIN_SEC = 5
export const NC_GROUPING_DEFAULT_SEC = 20
export const NC_GROUPING_MAX_SEC = 60

/**
 * GROUP WITHIN (operator, 2026-11-12). How long deliveries of one rule to one
 * target wait to be said together. The meaning of ABSENCE is by delivery kind
 * (`groupWithinSecOf`), so this is `.optional()` and never `.default()`: a Zod
 * default does not run on the addon cap path, and one default cannot be both
 * 5 (system events) and 0 (a detection). `0` is "send each one now".
 */
export const NC_GROUP_WITHIN_SYSTEM_DEFAULT_SEC = 5
export const NC_GROUP_WITHIN_OTHER_DEFAULT_SEC = 0
export const NC_GROUP_WITHIN_MAX_SEC = 300

/** Client-supplied rule fields (server stamps id/createdBy/createdAt/updatedAt). */
export const NcRuleInputSchema = z.object({
  name: z.string().min(1).max(200),
  enabled: z.boolean().default(true),
  delivery: NcDeliverySchema,
  conditions: NcConditionsSchema.default({}),
  schedule: NcScheduleSchema.optional(),
  /**
   * A `device-events` / `system` rule's delivery (D647): absent or `instant`
   * is a notification per event; `summary` is one state summary per closed
   * window of its schedule. `.optional()` and never defaulted: absent must
   * keep meaning what every rule authored before D647 meant, with no
   * migration. Top-level rather than inside `conditions.systemEvent`, so a
   * client that does not know it (an older viewer re-sending `conditions`
   * whole) leaves it standing through the store's patch merge.
   */
  systemEventDelivery: NcSystemEventDeliverySchema.optional(),
  /** May be empty when `targetUsers` addresses at least one user — the
   *  "at least one addressee" invariant is enforced by the provider, because
   *  a cross-field refine here would break `NcRulePatchSchema.partial()`. */
  targets: z.array(NcRuleTargetSchema),
  /**
   * USERS this rule addresses in addition to `targets` (Phase 4). At fire
   * time each user fans out to the personal targets they own
   * (`config.ownerUserId`), filtered by that user's device access (`auth.usersWhoSeeDevice`) for the
   * firing camera — a user is never notified about a device they cannot open.
   * Per-user opt-outs (`disabledTargetIds`) still apply to the fanned-out
   * targets.
   */
  targetUsers: z.array(z.string()).optional(),
  /**
   * Per-target settings keyed by target id (#487): texts, schedule, priority.
   * Absent (and an absent entry) = the rule's own values. A patch that omits
   * the key keeps the stored map; a patch that names it REPLACES it whole —
   * `{}` empties it.
   */
  targetOverrides: NcTargetOverridesSchema.optional(),
  /** An absent `image` is the clean scene, for every rule kind (`resolveNcMediaImage`). */
  media: NcMediaPolicySchema.default({}),
  throttle: NcThrottleSchema.default({ cooldownSec: 60, scope: 'rule-device' }),
  /** Rules this one replaces (planning#1481). Absent = none. */
  replaces: NcReplacesSchema.optional(),
  /** `{{var}}` title/body. The variables are declared in `NC_TEMPLATE_VARS` (@dominevo/types) and depend on the rule kind — see `templateVarsFor`. */
  template: z
    .object({
      title: z.string().max(NC_TEMPLATE_TITLE_MAX_CHARS).optional(),
      body: z.string().max(2000).optional(),
    })
    .optional(),
  /** Canonical notification priority ordinal (1..5); per-target overridable. */
  priority: z.number().int().min(1).max(5).default(3),
  /**
   * Ownership/visibility key. Absent = admin/global rule (unchanged legacy
   * behaviour, visible to all, read-only in the viewer). Present = personal
   * rule owned by this userId. Server-stamped; never trusted from a client.
   */
  ownerUserId: z.string().optional(),
  /**
   * May a non-admin snooze this rule for EVERYONE, not just themselves?
   *
   * A snooze is personal by default — it silences the person who set it. This
   * opts THIS rule into the "the gardener is here all afternoon" case, where
   * silencing the camera for the whole household is legitimate. It silences
   * other people, so it is off unless a rule deliberately allows it.
   *
   * `.optional()`, deliberately NOT `.default()`: a Zod default does not run on
   * the addon cap path (three production failures in one day), so absent is
   * read as `false` by {@link canSetGlobal} in the engine. Admins are not bound
   * by this flag — see the scope rules on that function.
   */
  snoozeAllowGlobal: z.boolean().optional(),
  /**
   * The snooze durations THIS rule's notification offers as buttons, in
   * minutes.
   *
   * Three states, and all three are distinct — which is exactly why this is
   * `.optional()` and never `.default()`. A Zod default does not run on the
   * addon cap path (three production failures in one day), so a schema default
   * would collapse the first two:
   *
   * | value | meaning |
   * | --- | --- |
   * | absent | the operator never said ⇒ {@link NC_DEFAULT_SNOOZE_MINUTES} |
   * | `[]` | **no snooze buttons on this rule** — the explicit override |
   * | a list | these choices, de-duplicated and sorted, at most four |
   *
   * `.max(4)` because the notifier's own action budget is small (ntfy allows
   * three buttons in total) and a rule that spent it all on snooze choices
   * would push its own tap-through actions off the notification.
   *
   * An empty list is NOT an alarm exemption: a rule the alarm is about, or
   * that arms the panel, is exempt automatically and cannot be silenced by a
   * window from anywhere (D133).
   */
  snoozeOptions: z.array(z.number().int().min(1).max(NC_SNOOZE_MAX_MINUTES)).max(4).optional(),
  /**
   * Devices this rule ACTUATES — arm the alarm, open a gate, turn on a light.
   *
   * This is what makes the rule set the alarm's trigger set without the alarm
   * being a special case: arming is
   * `{ cap: 'alarm-panel', method: 'arm', args: { mode: 'away' } }`, the same
   * shape as every other actuation.
   */
  actions: NcRuleActionsSchema.optional(),
  /**
   * AI CONFIRM — see {@link NcConfirmSchema}. `.optional()`, never defaulted:
   * a rule that predates the gate must keep delivering byte-for-byte as it
   * did, and absent is the only way to say that without a migration.
   */
  confirm: NcConfirmSchema.optional(),
  /**
   * IMMEDIATE GROUPED (D692): the first matching subject opens a window of this many
   * seconds; the rule sends ONE message when the window closes — early, once every
   * subject in it is final, never before {@link NC_GROUPING_MIN_SEC} — naming everybody
   * the rule matched, with one mosaic tile per subject.
   * Absent = plain immediate (one message per track, at the first match).
   * Only an `immediate` DETECTION rule may carry it (`ruleGroupingApplies`, enforced on
   * save by the hub's grouping guard). `.optional()`, never `.default()`: the addon cap
   * path does not run Zod defaults.
   */
  groupingSec: z.number().int().min(NC_GROUPING_MIN_SEC).max(NC_GROUPING_MAX_SEC).optional(),
  /**
   * Hold deliveries of this rule to one target and, when two or more arrive
   * before the window ends, send them as one summary. Absent = the kind's
   * default (`groupWithinSecOf`): 5 s for a system-event rule, 0 for every
   * other kind. `0` sends each delivery as it does today.
   */
  groupWithinSec: z.number().int().min(0).max(NC_GROUP_WITHIN_MAX_SEC).optional(),
  /**
   * Keep its notifications in front on a phone for this many minutes (planning#1636). Absent =
   * the default of the kind (`keepInFrontMinOfRule`): 2 for a doorbell rule, 0 for every other.
   */
  keepInFrontMin: KeepInFrontMinSchema.optional(),
  /**
   * What the opened notification shows first (planning#1715): the camera `live`, its `clip` (or
   * GIF), or the `debug` tools; per-target overridable. Absent = its first attachment. Sent only to
   * a notifier with an opened view and only when the notification has what it names.
   */
  opensOn: NotificationOpensOnSchema.optional(),
  /**
   * An ALERT notification (`alert-critical`, `alert-error`, device attention)
   * carries the alert's own action — an open-URL button and, for an `invoke`
   * action, a token-authed button that runs it. Absent and `true` mean ON;
   * `false` switches it off for this rule. `.optional()`, never `.default()`
   * (a Zod default does not run on the addon cap path), so a rule authored
   * before this field keeps the action.
   */
  offerAlertAction: z.boolean().optional(),
  /**
   * Operator tags (D1054), kept on the rule like a core block's. Absent = no
   * tags. `.optional()`, never `.default()`: a partial `updateRule` patch that
   * does not name `tags` keeps the stored ones (the store merges), and an
   * editor empties them by sending `[]` (the store drops an empty list).
   * Renamed or removed fleet-wide only through the `tags` cap, which writes
   * here with `setRuleTags`.
   */
  tags: TagsFieldSchema.optional(),
  /** The ids of those tags, index-aligned with `tags` (D1089). Absent = names only; a `tags` write without ids drops them. */
  tagIds: TagIdsFieldSchema.optional(),
})
export type NcRuleInput = z.infer<typeof NcRuleInputSchema>

/**
 * The rule kinds that carry tags (D1054) — each one its own store. Every kind
 * labels its rules the same way; this names which store a tag write goes to.
 */
export const NcTaggedRuleKindSchema = z.enum([
  'event',
  'summary',
  'timelapse',
  'calendar-events',
  'device-report',
])
export type NcTaggedRuleKind = z.infer<typeof NcTaggedRuleKindSchema>

/** One rule's tags, as the `tags` cap reads them across every kind. */
export const NcRuleTagsEntrySchema = z.object({
  kind: NcTaggedRuleKindSchema,
  ruleId: z.string(),
  tags: z.array(z.string()),
  /** The tag ids, index-aligned with `tags`; `[]` for a rule not migrated yet. */
  tagIds: z.array(z.string()),
})
export type NcRuleTagsEntry = z.infer<typeof NcRuleTagsEntrySchema>

/**
 * Partial patch for `updateRule` — any subset of the input fields, plus the
 * persisted-only {@link NcRuleSchema} `disabledTargetIds` set. The latter is
 * NOT a client-authored input field (it lives on the persisted rule, not the
 * input), so it is added here explicitly to let the store's per-target opt-out
 * toggle round-trip through the shared `update` path. Viewer opt-out mutations
 * still flow through `nc.setRuleTargetEnabled` (owner-checked), never a raw
 * `updateRule` patch.
 */
export const NcRulePatchSchema = NcRuleInputSchema.partial().extend({
  disabledTargetIds: z.array(z.string()).optional(),
  /**
   * `.partial()` DOES NOT REMOVE A FIELD'S `.default()`.
   *
   * It makes the key optional to SUPPLY; the parse still materialises the
   * default when the key is absent. And `NcRuleStore.update` merges with
   * `{ ...existing, ...patch }`, so a materialised key OVERWRITES the stored
   * one — which made every partial edit destructive:
   *
   *   nc.updateRule({ throttle })         → conditions reset to `{}`
   *   nc.setRuleTargetEnabled(...)        → conditions reset to `{}`
   *   setEnabled(ruleId, false)           → conditions reset to `{}`
   *
   * A rule scoped to one camera and one zone silently became a rule that
   * matches EVERY event on EVERY camera, and lost its `media` policy
   * (image / gif / clip) and its `priority` at the same time. Seen
   * live on 2026-08-12: a rule scoped to device 102 fired on 104 and 101
   * within a minute of a two-field patch.
   *
   * So every defaulted field is re-declared here WITHOUT its default. The
   * inner defaults still apply when the caller DOES send the key — `{}` for
   * conditions remains a real instruction ("clear them") — and only the
   * absent key is now genuinely absent.
   */
  enabled: z.boolean().optional(),
  /**
   * Replaces the stored conditions, but for `serviceValue`: an editor that does not know the gate
   * sends the conditions without it, so absent KEEPS the stored one and `null` removes it.
   */
  conditions: NcConditionsSchema.extend({
    serviceValue: NcServiceValueConditionSchema.nullable().optional(),
  }).optional(),
  media: NcMediaPolicySchema.optional(),
  throttle: NcThrottleSchema.optional(),
  priority: z.number().int().min(1).max(5).optional(),
})
export type NcRulePatch = z.infer<typeof NcRulePatchSchema>

/**
 * Keys an older client may still name in `clear` (D692 §2.3). Accepted so its saves are never
 * refused. They are no longer rule fields: `NcRuleStore.update` only strips them from the
 * STORED row, and `NcRuleStore.load` projects what a stored row still carries (D692 §9).
 * Removed one release after the viewer pin in dominevo-server stops sending them.
 */
export const NC_RULE_RETIRED_CLEAR_KEYS = ['waitForEnhancement', 'groupIdleSec'] as const

/**
 * Is this clearable key one of the retired ones? A type guard, so the store can split the
 * `clear` list WITHOUT a cast: a retired key is no property of `NcRulePatch` or `NcRule`, and
 * indexing either with it does not compile.
 */
export function isRetiredClearKey(key: string): key is (typeof NC_RULE_RETIRED_CLEAR_KEYS)[number] {
  return NC_RULE_RETIRED_CLEAR_KEYS.some((retired) => retired === key)
}

/**
 * Optional rule fields an editor may EMPTY on an update.
 *
 * `updateRule` merges `{ ...existing, ...patch }`, so an omitted key keeps its
 * stored value — which is what a partial patch must do, and exactly why a
 * field emptied in an editor used to survive the save. An editor names here
 * the keys it AUTHORS and found empty; the store removes them before the
 * merge. A `schedule` cannot be sent empty at all (`windows.min(1)`), so this
 * is the only way to remove one.
 */
export const NC_RULE_CLEARABLE_KEYS = [
  'template',
  'schedule',
  'targetUsers',
  'snoozeOptions',
  'snoozeAllowGlobal',
  'actions',
  'confirm',
  'groupingSec',
  'replaces',
  'opensOn',
  // The retired keys, spelled out (not spread) so the viewer-mirror guard can read the
  // list as literals; the grouping spec pins that this tail EQUALS NC_RULE_RETIRED_CLEAR_KEYS.
  'waitForEnhancement',
  'groupIdleSec',
] as const
export const NcRuleClearableKeySchema = z.enum(NC_RULE_CLEARABLE_KEYS)
export type NcRuleClearableKey = z.infer<typeof NcRuleClearableKeySchema>

export const NcRuleUpdateInputSchema = z.object({
  ruleId: z.string(),
  patch: NcRulePatchSchema,
  clear: z.array(NcRuleClearableKeySchema).optional(),
})
export type NcRuleUpdateInput = z.infer<typeof NcRuleUpdateInputSchema>

/** A persisted rule. */
export const NcRuleSchema = NcRuleInputSchema.extend({
  keepInFrontMin: StoredKeepInFrontMinSchema,
  opensOn: StoredOpensOnSchema,
  targetOverrides: StoredNcTargetOverridesSchema.optional(),
  id: z.string(),
  /** userId of the admin who created the rule (server-stamped caller). */
  createdBy: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
  /**
   * Per-target opt-out set. A targetId here is suppressed for THIS rule at
   * send time. Only a target's OWNER may add/remove its id (server-checked
   * in `nc.setRuleTargetEnabled`). Defaults to empty.
   */
  disabledTargetIds: z.array(z.string()).default([]),
})
export type NcRule = z.infer<typeof NcRuleSchema>

// ── getStandingState output (planning#1667) ─────────────────────────

/**
 * The open states the system notifications stand on, as facts and without words. A family is `null`
 * when its ledger or the node directory did not answer: never read as "nothing is open".
 */
export const NcStandingStateSchema = z.object({
  /** The percentage a battery is judged low at. */
  batteryLowPercent: z.number(),
  batteries: z.array(z.object({ deviceId: z.number(), since: z.number() })).nullable(),
  consumables: z
    .array(
      z.object({
        deviceId: z.number(),
        key: z.string(),
        thresholdPercent: z.number(),
        since: z.number(),
      }),
    )
    .nullable(),
  nodesDown: z.array(z.object({ nodeId: z.string(), since: z.number().nullable() })).nullable(),
  /** Updates waiting, and updates that failed. One entry per package and node. */
  updates: z
    .array(
      z.object({
        name: z.string(),
        nodeId: z.string(),
        version: z.string().nullable(),
        failed: z.boolean(),
        since: z.number().nullable(),
      }),
    )
    .nullable(),
})
export type NcStandingState = z.infer<typeof NcStandingStateSchema>

// ── previewStateSummary output (D647) ───────────────────────────────

/**
 * The state-summary SECTIONS (D647 / D698 / D708): the D637 kind groups that
 * report a still-true state. `addons` is the crash-looped addons only and
 * `addon-updates` the addons that are behind (D708 split them). `backups-exports` and `alarm` are not sections — a completed
 * job is not an open state, and the alarm stays instant.
 */
export const NC_STATE_SUMMARY_SECTION_IDS = [
  'device-state',
  'streams',
  'battery',
  'consumables',
  'detection-blind',
  'nodes',
  'addons',
  'addon-updates',
  'updates',
] as const

export const NcStateSummarySectionIdSchema = z.enum(NC_STATE_SUMMARY_SECTION_IDS)
export type NcStateSummarySectionId = z.infer<typeof NcStateSummarySectionIdSchema>

/** One section of a previewed state summary. `unavailable` = its state could not be read. */
export const NcStateSummaryPreviewSectionSchema = z.object({
  id: NcStateSummarySectionIdSchema,
  status: z.enum(['read', 'unavailable']),
  items: z.number().int().nonnegative(),
  reason: z.string().optional(),
})
export type NcStateSummaryPreviewSection = z.infer<typeof NcStateSummaryPreviewSectionSchema>

/**
 * One notification a previewed summary would send (D698): the whole summary on
 * a `rule` split (no `section`), one section's on a `section` split.
 */
export const NcStateSummaryPreviewRowSchema = z.object({
  section: NcStateSummarySectionIdSchema.optional(),
  /** The section's name on a per-section row; every reported section's, joined, on a combined one. */
  title: z.string(),
  text: z.string(),
  count: z.number().int().nonnegative(),
})
export type NcStateSummaryPreviewRow = z.infer<typeof NcStateSummaryPreviewRowSchema>

/** One reading of a `serviceValue` gate: `verdict: null` = not known, and `whenUnknown` decided. */
export const NcServiceGateReadingSchema = z.object({
  verdict: z.boolean().nullable(),
  /** Why it is not known, as the services door says it. */
  reason: ServiceReasonSchema.optional(),
  whenUnknown: NcWhenUnknownSchema,
  /** What the gate lets the rule do: the verdict, or the choice when there is none. */
  passes: z.boolean(),
})
export type NcServiceGateReading = z.infer<typeof NcServiceGateReadingSchema>

/**
 * The summary a rule would send now. `empty` = nothing to report and every
 * section read: such a summary is NOT sent. `dropped` counts the open states
 * the rule's own filters (or a camera mute) left out, by reason.
 * `excludedGroups` names the kind groups selected that have no state to report
 * (backups & exports). `split` and `rows` (D698) say how it would be sent —
 * optional, so an older hub's answer still parses.
 */
export const NcStateSummaryPreviewSchema = z.object({
  empty: z.boolean(),
  count: z.number().int().nonnegative(),
  text: z.string(),
  sections: z.array(NcStateSummaryPreviewSectionSchema),
  dropped: z.record(z.string(), z.number().int().nonnegative()),
  excludedGroups: z.array(z.string()),
  split: NcStateSummarySplitSchema.optional(),
  rows: z.array(NcStateSummaryPreviewRowSchema).optional(),
  /** The rule's `serviceValue` gate, read for the house; when it does not pass nothing is sent. */
  serviceValue: NcServiceGateReadingSchema.optional(),
})
export type NcStateSummaryPreview = z.infer<typeof NcStateSummaryPreviewSchema>

// ── testRule dry-run output ─────────────────────────────────────────

export const NcTestResultSchema = z.object({
  recordId: z.string(),
  recordKind: z.enum(['object-event', 'track', 'device-event', 'package-event', 'system-event']),
  deviceId: z.number(),
  timestamp: z.number(),
  wouldFire: z.boolean(),
  /** Condition id that failed (first failing group), when `wouldFire` is false. */
  failedCondition: z.string().optional(),
  className: z.string().optional(),
  label: z.string().optional(),
  /** The rule's `serviceValue` gate as it reads NOW; absent when the rule has none. */
  serviceValue: NcServiceGateReadingSchema.optional(),
})
export type NcTestResult = z.infer<typeof NcTestResultSchema>

// ── Template-variable catalog ───────────────────────────────────────

/** The rule kinds, as data. `NcRuleKind` in `notification/rule-kinds.ts` is
 *  `z.infer` of this schema — one shape, no twin. `mixed` is DERIVED
 *  (a stored system rule whose kinds span families, D637) and never authored. */
export const NcRuleKindSchema = z.enum([
  'detection',
  'sensor',
  'occupancy',
  'sound',
  'device-events',
  'system',
  'alarm',
  'mixed',
])

/**
 * The kinds a SERVED template-variable descriptor may name: the five that
 * existed before D637, frozen. `getTemplateCatalog` ships `kinds` to every
 * installed viewer, and a viewer at `@dominevo/types` 1.2.25x parses them with a
 * strict five-member enum — one `device-events` in one descriptor fails the
 * whole catalog parse. So the WIRE says `system`, and the MATCH widens it:
 * `templateVarKindApplies` reads a `system` descriptor as applying to every
 * system rule kind (`device-events`, `system`, `alarm`, `mixed`).
 */
export const NcTemplateVarKindSchema = z.enum([
  'detection',
  'sensor',
  'occupancy',
  'sound',
  'system',
])
export type NcTemplateVarKind = z.infer<typeof NcTemplateVarKindSchema>

/**
 * The default title/body a rule of one SITUATION is delivered with when the
 * operator wrote no template — served so an editor can pre-fill it (and the
 * operator can rebuild it from placeholders) instead of starting from a blank
 * box that, once saved, silently replaces it. `id` names the situation inside
 * a rule `kind`: `appliance-cycle` is a `sensor` rule whose device is an
 * appliance finishing a cycle. Texts are raw templates (`{{var}}` intact), in
 * the hub's current language and with its overrides applied.
 */
export const NcTemplateDefaultSchema = z.object({
  id: z.enum(['appliance-cycle']),
  kind: NcRuleKindSchema,
  title: z.string(),
  body: z.string(),
})
export type NcTemplateDefault = z.infer<typeof NcTemplateDefaultSchema>

/** Which producer renders a template: an ordinary rule, a timelapse, a digest. */
export const NcTemplateFamilySchema = z.enum(['rule', 'timelapse', 'summary'])
export type NcTemplateFamily = z.infer<typeof NcTemplateFamilySchema>

/** Which text field of that producer. `previewText` is the timelapse frame
 *  caption, `captionText` the digest mosaic caption — both see fewer vars. */
export const NcTemplateFieldSchema = z.enum(['title', 'body', 'previewText', 'captionText'])
export type NcTemplateField = z.infer<typeof NcTemplateFieldSchema>

export const NcTemplateVarGroupSchema = z.enum([
  'subject',
  'place',
  'time',
  'rule',
  'occupancy',
  'sound',
  'sensor',
  'system',
  'digest',
  'ai',
])
export type NcTemplateVarGroup = z.infer<typeof NcTemplateVarGroupSchema>

/**
 * ONE `{{var}}` a notification template may name.
 *
 * `families` / `fields` / `kinds` / `deliveries` / `systemEventKinds` say WHERE
 * it has a value; absent = no restriction on that axis. `systemEventKinds` is
 * read only for a system-event rule (any family, or `mixed`). `dynamic` declares a FAMILY of names
 * (`count_<class>`): the descriptor's `name` is the example member.
 */
export const NcTemplateVarDescriptorSchema = z.object({
  name: z.string().regex(/^\w+$/),
  label: z.string(),
  description: z.string().optional(),
  example: z.string(),
  group: NcTemplateVarGroupSchema,
  families: z.array(NcTemplateFamilySchema).min(1),
  fields: z.array(NcTemplateFieldSchema).optional(),
  kinds: z.array(NcTemplateVarKindSchema).optional(),
  deliveries: z.array(NcDeliverySchema).optional(),
  systemEventKinds: z.array(NcSystemEventKindSchema).optional(),
  /**
   * Which system-event DELIVERY has a value for it (D647). Absent = an
   * instant row only when the descriptor names `systemEventKinds` (a
   * per-event fact: a summary row has no single device), and both otherwise.
   * `['summary']` marks the state-summary vocabulary (`{{summaryText}}`, ...).
   */
  systemEventDeliveries: z.array(NcSystemEventDeliveryModeSchema).optional(),
  dynamic: z
    .union([
      z.object({ prefix: z.literal('count_'), from: z.literal('classes') }),
      z.object({
        prefix: z.literal('payload_'),
        from: z.literal('addonEventPayload'),
      }),
    ])
    .optional(),
})
export type NcTemplateVarDescriptor = z.infer<typeof NcTemplateVarDescriptorSchema>

/** What an editor knows about the field being edited. */
export const NcTemplateVarContextSchema = z.object({
  family: NcTemplateFamilySchema,
  field: NcTemplateFieldSchema,
  kind: NcRuleKindSchema.optional(),
  delivery: NcDeliverySchema.optional(),
  systemEventKinds: z.array(NcSystemEventKindSchema).optional(),
  /** The rule's system-event delivery (D647); absent = instant. */
  systemEventDelivery: NcSystemEventDeliveryModeSchema.optional(),
  /**
   * The payload keys of the addon event kinds the rule selected (planning#855): the editor reads
   * them off the registry. When present, `payload_<key>` is offered per key instead of as a family.
   */
  addonEventPayloadKeys: z.array(z.string()).optional(),
})
export type NcTemplateVarContext = z.infer<typeof NcTemplateVarContextSchema>

/** Input to `previewTemplate` — the editor's own context, plus the draft text. */
export const NcTemplatePreviewInputSchema = z.object({
  context: NcTemplateVarContextSchema,
  template: z.object({
    title: z.string().max(500).optional(),
    body: z.string().max(2000).optional(),
  }),
})
export type NcTemplatePreviewInput = z.infer<typeof NcTemplatePreviewInputSchema>

/** How many authored device-command buttons one notification may carry. */
export const NC_DEVICE_COMMAND_BUTTONS_MAX = 3
/** The longest label a device-command button may carry. */
export const NC_DEVICE_COMMAND_BUTTON_LABEL_MAX = 40

/**
 * One button a caller outside the centre (an automation, an Action) asks for:
 * run ONE vocabulary action (D983) on ONE device when it is tapped.
 */
export const NcDeviceCommandButtonSchema = z.object({
  /** The id the button travels under; unique within the notification. */
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(NC_DEVICE_COMMAND_BUTTON_LABEL_MAX),
  deviceId: z.number().int(),
  /** The vocabulary action id (`workload.restart`). It must take no open args. */
  actionId: z.string().min(1),
})
export type NcDeviceCommandButton = z.infer<typeof NcDeviceCommandButtonSchema>

export const NcMintDeviceCommandButtonsInputSchema = z.object({
  /** The notification target the buttons will be delivered to. */
  targetId: z.string().min(1),
  buttons: z.array(NcDeviceCommandButtonSchema).min(1).max(NC_DEVICE_COMMAND_BUTTONS_MAX),
})
export type NcMintDeviceCommandButtonsInput = z.infer<typeof NcMintDeviceCommandButtonsInputSchema>

/** Why a requested device-command button was not minted. */
export const NcDeviceCommandButtonDropReasonSchema = z.enum([
  'unknown-action',
  'action-needs-values',
  'no-actuator',
  'no-public-url',
  'link-only-target',
])
export type NcDeviceCommandButtonDropReason = z.infer<typeof NcDeviceCommandButtonDropReasonSchema>

export const NcMintDeviceCommandButtonsResultSchema = z.object({
  /** The buttons that were minted, each with its own single-use callback URL. */
  actions: z.array(NotificationActionSchema),
  /** The buttons that were not, each with the reason (also logged). */
  dropped: z.array(z.object({ id: z.string(), reason: NcDeviceCommandButtonDropReasonSchema })),
})
export type NcMintDeviceCommandButtonsResult = z.infer<
  typeof NcMintDeviceCommandButtonsResultSchema
>

/**
 * The media a test notification may carry: a subset of the attachment media types.
 * `live` is the live-view exchange link a rule notification carries (`live-grant`).
 */
export const NcTestMediaKindSchema = AttachmentMediaTypeSchema.extract([
  'image',
  'gif',
  'video',
  'live',
])
export type NcTestMediaKind = z.infer<typeof NcTestMediaKindSchema>
export const NC_TEST_MEDIA_KINDS_MAX = 4

/**
 * A typed push action as the hub's push-action route hands it over (planning#1263). `n` is the
 * delivery id the phone got as its notification id; `userId` is the person the route's own
 * signed capability named. The centre decides what the action does and who may run it.
 */
export const NcPushActionInputSchema = z.object({
  n: z.string().min(1),
  userId: z.string().min(1),
  type: PushActionTypeSchema,
  /** Minutes, for `SNOOZE` and `POSTPONE`. */
  value: z.number().optional(),
})
export type NcPushActionInput = z.infer<typeof NcPushActionInputSchema>

export const NC_PUSH_ACTION_REFUSALS = [
  'unknown-notification',
  'expired',
  'not-allowed',
  'bad-value',
] as const
export const NcPushActionRefusalSchema = z.enum(NC_PUSH_ACTION_REFUSALS)
export type NcPushActionRefusal = z.infer<typeof NcPushActionRefusalSchema>

export const NcPushActionResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    /**
     * The silence windows a `SNOOZE` opened, one per device the notification names (D1352):
     * taking the press back is `cancelSnooze` on exactly these. Absent on every other action.
     */
    snoozeIds: z.array(z.string()).optional(),
  }),
  z.object({ ok: z.literal(false), reason: NcPushActionRefusalSchema }),
])
export type NcPushActionResult = z.infer<typeof NcPushActionResultSchema>

/** Why `produceTestMedia` made no link for one kind. Closed: a new cause is a new member. */
export const NcTestMediaRefusalSchema = z.enum([
  /** The user the media is for may not see the camera. Nothing was produced. */
  'no-access',
  'camera-not-found',
  'not-a-camera',
  /** The camera answered no snapshot. */
  'no-snapshot',
  /** No rule asks this camera's clip ring to retain footage, so there is nothing to cut. */
  'no-clip-ring',
  /** The ring was asked and the cut came back without this kind. */
  'clip-empty',
  /** The producer threw. */
  'render-failed',
  /** The bytes exist but the hub has no externally reachable address to link them from. */
  'no-public-url',
  /** The bytes exist but the hub artifact store took none of them (refused, or not reachable from this node). */
  'store-refused',
  /** The hub cannot produce this kind here (no snapshot or ring producer, no live-grant minter). */
  'not-supported',
  /** A media test for this user (an admin's: for this camera) is still running. One at a time. */
  'busy',
  /** The centre cannot check the camera or was not reached, so nothing is produced. */
  'producer-unavailable',
])
export type NcTestMediaRefusal = z.infer<typeof NcTestMediaRefusalSchema>

export const NcProduceTestMediaInputSchema = z.object({
  cameraDeviceId: z.number().int().positive(),
  kinds: z.array(NcTestMediaKindSchema).min(1).max(NC_TEST_MEDIA_KINDS_MAX),
  /**
   * The NON-admin user the media is for. When set, media is produced only if that user may
   * be told about the camera, by the same access a rule delivery applies; otherwise every
   * kind is refused `no-access`. Absent means the caller already vouches (an admin's test).
   */
  audienceUserId: z.string().min(1).optional(),
  /**
   * Whose live view a `live` kind opens: the asking user, admin or not. Defaults to
   * `audienceUserId`; with neither, `live` is refused `no-access` (a grant opens somebody's view).
   */
  liveUserId: z.string().min(1).optional(),
})
export type NcProduceTestMediaInput = z.infer<typeof NcProduceTestMediaInputSchema>

export const NcTestMediaItemSchema = z.discriminatedUnion('status', [
  z.object({
    kind: NcTestMediaKindSchema,
    status: z.literal('produced'),
    /** A signed, expiring, externally reachable link to the media. */
    url: z.string(),
  }),
  z.object({
    kind: NcTestMediaKindSchema,
    status: z.literal('refused'),
    reason: NcTestMediaRefusalSchema,
  }),
])
export type NcTestMediaItem = z.infer<typeof NcTestMediaItemSchema>

export const NcProduceTestMediaResultSchema = z.object({
  /** One entry per requested kind, in the order asked (duplicates folded). */
  media: z.array(NcTestMediaItemSchema),
})
export type NcProduceTestMediaResult = z.infer<typeof NcProduceTestMediaResultSchema>

export const NcTemplatePreviewSchema = z.object({
  title: z.string().nullable(),
  body: z.string().nullable(),
  /** Names the template uses that this context never fills — they render empty. */
  unknown: z.array(z.string()),
})
export type NcTemplatePreview = z.infer<typeof NcTemplatePreviewSchema>

// ── Machine-readable condition catalog ──────────────────────────────

export const NcConditionDescriptorSchema = z.object({
  /** Field id inside `NcConditions` (or `'schedule'` for the rule-level group). */
  id: z.string(),
  group: z.enum([
    'scope',
    'class',
    'zones',
    'quality',
    'label',
    'schedule',
    /** DEVICE-EVENT trigger conditions (sensor kinds / event-type tokens). */
    'device',
    /** PACKAGE-EVENT trigger conditions (phase). */
    'package',
    /** DEVICE-EVENT occupancy-edge conditions (ZoneAnalytics count). */
    'occupancy',
    /**
     * IMMEDIATE sustained-sound conditions. The viewer mirrored this member
     * before the hub served it (its parse DROPS an undecodable descriptor), so
     * a client older than this train loses the widget and never the rule.
     */
    'audio',
    /** Infrastructure/liveness/update event conditions. */
    'system',
  ]),
  label: z.string(),
  /** Editor widget the UI renders — never hardcode per-condition forms. */
  valueType: z.enum([
    'deviceIdList',
    /**
     * A device list that EXCLUDES (`devicesExclude`, D641). The same picker as
     * `deviceIdList`; a separate member so a client that binds every
     * `deviceIdList` to `devices` drops it instead of mis-writing it.
     */
    'deviceIdExcludeList',
    'stringList',
    'number01',
    /** Unbounded non-negative number (e.g. dwell seconds). */
    'number',
    /** Single choice over the detection-source set. */
    'sourceSelect',
    'zoneSelection',
    'zoneIdList',
    'schedule',
    'plateMatcher',
    /** Single choice over the package-phase set (delivered/picked-up/both). */
    'packagePhase',
    /** Single choice over the zone-crossing direction set (enter/exit/any). */
    'crossingSelect',
    /** Single choice over a boolean sensor's edge (absent/raised/cleared) — D640. */
    'sensorTransition',
    /** Sensor-dwell editor (state + after + optional repeat / end follow-up) — planning#1145. */
    'sensorDwell',
    /** Appliance-cycle floor editor (min duration seconds + min energy kWh) — planning#1224. */
    'applianceCycle',
    /** Lock user picker (observed principals + free text) - planning#1234. */
    'lockUsers',
    /** Multi-choice over the ways a lock is operated (served as `options`) - planning#1234. */
    'lockMethods',
    /** Personal-rule polygon draw (MaskPolygonShape[]). */
    'polygonDraw',
    /** Occupancy-edge editor (zone/class + op + count + sustain). */
    'occupancy',
    /** Sustained-sound editor (labels + dBFS floor + hit % + window), as a set. */
    'audio',
    /** Device picker + multi-select over THAT device's state vocabulary. */
    'deviceState',
    /** Device → numeric field → comparison → value in the field's unit (planning#1145). */
    'deviceReading',
    /** Service → item → value → comparison, and what the rule does while it is not known (planning#1662). */
    'serviceValue',
    /** Scene picker (live state beside each) + required state + which boolean. */
    'scene',
    /** System-event kind picker with optional device/node/package filters. */
    'systemEvent',
  ]),
  operator: z.enum(['in', 'notIn', 'anyOf', 'allOf', 'gte', 'fuzzyIn', 'withinSchedule']),
  /** Which delivery kinds the condition applies to. */
  appliesTo: z.array(NcDeliverySchema),
  phase: z.string(),
  description: z.string().optional(),
  /**
   * The CHOICES for a single-choice widget (`sourceSelect`, `crossingSelect`,
   * `packagePhase`, …), served with the descriptor.
   *
   * Before this the descriptor said which widget to render and not what to put
   * in it, so every option list lived in three places: this file's enums, the
   * admin's `NC_*_OPTIONS` and the viewer's `NC_*_VALUES`. That triple mirror
   * is the drift that emptied the viewer's rule editor on 2026-08-04 — the app
   * mirrors the cap by hand, so it is only ever as current as its last build.
   *
   * With the options on the wire, a condition of an EXISTING `valueType` costs
   * zero client changes. Clients keep a local fallback for an older hub that
   * does not send them; absent here is "use your own list", not "no choices".
   */
  options: z
    .array(
      z.object({
        /** Written to the rule verbatim. `''` means the ABSENT state. */
        value: z.string(),
        label: z.string(),
        /** What THIS choice matches — shown one at a time, under the control. */
        hint: z.string().optional(),
      }),
    )
    .readonly()
    .optional(),
})
export type NcConditionDescriptor = z.infer<typeof NcConditionDescriptorSchema>

/**
 * The P1 condition surface as data — served by `getConditionCatalog` so
 * rule editors render from the catalog, not hardcoded forms (spec §4.2).
 */
export const NC_CONDITION_CATALOG: readonly NcConditionDescriptor[] = [
  {
    id: 'systemEvent',
    group: 'system',
    label: 'System event',
    valueType: 'systemEvent',
    options: [
      { value: 'device-online', label: 'Device online' },
      { value: 'device-offline', label: 'Device offline' },
      { value: 'device-disabled', label: 'Device switched off' },
      { value: 'device-enabled', label: 'Device switched on' },
      { value: 'stream-online', label: 'Stream online' },
      { value: 'stream-offline', label: 'Stream offline' },
      { value: 'node-online', label: 'Node online' },
      { value: 'node-offline', label: 'Node offline' },
      { value: 'node-restarting', label: 'Node restarting' },
      { value: 'node-updating', label: 'Node updating (restart imminent)' },
      {
        value: 'node-inference-unavailable',
        label: 'Node has no usable inference device',
      },
      { value: 'node-decode-failed', label: 'Node video decode not producing frames' },
      { value: 'detection-blind', label: 'Camera detecting nothing' },
      { value: 'motion-noisy', label: 'Camera motion constant, no subject' },
      { value: 'motion-calm', label: 'Camera motion calm again' },
      { value: 'package-llm-silent', label: 'Package confirm not answering' },
      {
        value: 'package-llm-answered',
        label: 'Package confirm answering again',
      },
      { value: 'recording-stalled', label: 'Recording stalled' },
      { value: 'recording-healthy', label: 'Recording healthy again' },
      {
        value: 'recording-degraded',
        label: 'Recording degraded (restart storm)',
      },
      { value: 'device-attention-required', label: 'Device needs attention' },
      {
        value: 'device-attention-resolved',
        label: 'Device attention resolved',
      },
      { value: 'device-command', label: 'Command given to a device' },
      {
        value: 'climate-window-open',
        label: 'Window open while the climate runs',
      },
      { value: 'storage-location-low', label: 'Storage location low' },
      {
        value: 'storage-location-critical',
        label: 'Storage location critical',
      },
      { value: 'storage-location-ok', label: 'Storage location ok again' },
      { value: 'storage-drain-progress', label: 'Storage drain progress' },
      { value: 'storage-drain-complete', label: 'Storage drain complete' },
      {
        value: 'addon-crash-loop',
        label: 'Addon stopped after repeated crashes',
      },
      { value: 'addon-update-available', label: 'Addon update available' },
      { value: 'server-update-available', label: 'Server update available' },
      {
        value: 'wrapper-update-available',
        label: 'Container / app update available',
      },
      { value: 'addon-updated', label: 'Addons updated' },
      { value: 'server-updated', label: 'Server updated' },
      { value: 'device-battery-low', label: 'Battery low' },
      { value: 'device-battery-normal', label: 'Battery back to normal' },
      { value: 'device-consumable-low', label: 'Consumable low' },
      { value: 'device-consumable-normal', label: 'Consumable replaced' },
      { value: 'export-completed', label: 'Export completed' },
      { value: 'backup-completed', label: 'Backup completed' },
      { value: 'addon-event', label: 'Addon event' },
      { value: 'alert-critical', label: 'Critical alert raised' },
      { value: 'alert-error', label: 'Error alert raised' },
      { value: 'alert-critical-resolved', label: 'Critical alert resolved' },
      { value: 'rule-broken', label: 'Notification rule broken' },
      { value: 'rule-repaired', label: 'Notification rule repaired' },
      { value: 'alarm-arm-refused', label: 'Alarm arm refused' },
      {
        value: 'alarm-check-failed',
        label: 'Alarm check failed (armed anyway)',
      },
      { value: 'alarm-arming', label: 'Alarm arming (exit delay)' },
      { value: 'alarm-armed', label: 'Alarm armed' },
      { value: 'alarm-pending', label: 'Alarm entry delay started' },
      { value: 'alarm-triggered', label: 'Alarm triggered' },
      { value: 'alarm-rearmed', label: 'Alarm re-armed after siren' },
      { value: 'alarm-sensor-bypass', label: 'Alarm sensor bypass' },
      { value: 'alarm-lock-failed', label: 'Lock not locked by the alarm' },
      { value: 'alarm-disarmed', label: 'Alarm disarmed' },
    ],
    operator: 'in',
    appliesTo: ['system-event'],
    phase: 'P1',
    description:
      'Infrastructure and update events. Device liveness covers EVERY device type — narrow it by device type (cameras only, say) and/or by device, node events by node id, and addon updates by package name.',
  },
  {
    id: 'devices',
    group: 'scope',
    // Not "Cameras". The list has offered every device type since the Devices
    // tab shipped, and a label that says cameras is how an operator concludes
    // their contact sensor does not belong here.
    label: 'Devices',
    valueType: 'deviceIdList',
    operator: 'in',
    appliesTo: ['immediate', 'track-end', 'device-event', 'package-event'],
    phase: 'P1',
    description:
      'Restrict the rule to these devices; absent = all devices. A sensor event ' +
      'matches either the SENSOR that fired or the camera it is attributed to, so ' +
      'a rule may name either one.',
  },
  {
    // D641. Its own valueType, not `deviceIdList`: a viewer built before D641
    // renders EVERY `deviceIdList` descriptor as the `devices` picker, so a
    // second one would draw the include list twice and write the exclusion
    // into `devices`. An unknown valueType is dropped by the viewer's per-item
    // parse instead — the widget is missing, never wrong.
    id: 'devicesExclude',
    group: 'scope',
    label: 'Excluded devices',
    valueType: 'deviceIdExcludeList',
    operator: 'notIn',
    appliesTo: ['immediate', 'track-end', 'device-event', 'package-event'],
    phase: 'P1',
    description:
      'Every device except these. Judged on the same device ids as Devices: a sensor event ' +
      'is excluded by the SENSOR that fired or by the camera it is attributed to.',
  },
  {
    id: 'classes',
    group: 'class',
    label: 'Object classes',
    valueType: 'stringList',
    operator: 'in',
    appliesTo: ['immediate', 'track-end', 'package-event'],
    phase: 'P1',
    description: 'Any overlap with the detection class set passes.',
  },
  {
    id: 'classesExclude',
    group: 'class',
    label: 'Excluded classes',
    valueType: 'stringList',
    operator: 'notIn',
    appliesTo: ['immediate', 'track-end', 'package-event'],
    phase: 'P1',
  },
  {
    id: 'minConfidence',
    group: 'quality',
    label: 'Minimum confidence',
    valueType: 'number01',
    operator: 'gte',
    appliesTo: ['immediate', 'track-end', 'package-event'],
    phase: 'P1',
  },
  {
    id: 'zones',
    group: 'zones',
    label: 'Zones',
    valueType: 'zoneSelection',
    operator: 'anyOf',
    appliesTo: ['immediate', 'track-end', 'package-event'],
    phase: 'P1',
    description: 'The zones the subject must be in (included) or never in (excluded).',
  },
  {
    id: 'zonesExclude',
    group: 'zones',
    label: 'Excluded zones',
    valueType: 'zoneIdList',
    operator: 'notIn',
    appliesTo: ['immediate', 'track-end', 'package-event'],
    phase: 'P1',
  },
  {
    id: 'crossing',
    group: 'zones',
    label: 'Zone crossing',
    valueType: 'crossingSelect',
    // Three choices and no "not set" (D690): absent IS entering, so entering
    // is served as the ABSENT value `''` — the wire an old viewer (≤1.0.565)
    // reads as "unset = entering" (it filters `enter` out and binds
    // `value ?? ''`). Serving `enter` instead left that viewer with no way
    // back to entering. Editors show `''` as Entering and write it as absent.
    options: [
      {
        value: '',
        label: 'Entering',
        hint: 'Entries and ordinary movement; never an exit.',
      },
      { value: 'exit', label: 'Leaving', hint: 'Only an exit from a zone.' },
      {
        value: 'any',
        label: 'Entering or leaving',
        hint: 'Entries, exits and ordinary movement.',
      },
    ],
    operator: 'in',
    // Immediate only: a crossing is a per-event fact; a closed track carries
    // none (see the condition's schema doc).
    appliesTo: ['immediate'],
    phase: 'P1',
    description: 'Which way the subject crosses the zone.',
  },
  {
    id: 'labelEquals',
    group: 'label',
    label: 'Label equals',
    valueType: 'stringList',
    operator: 'in',
    appliesTo: ['immediate', 'track-end'],
    phase: 'P1',
    description: 'Exact match on the collapsed label (identity / plate / subclass).',
  },
  {
    id: 'identities',
    group: 'label',
    label: 'Known faces',
    valueType: 'stringList',
    operator: 'in',
    appliesTo: ['immediate', 'track-end'],
    phase: 'P1',
    description:
      'Only recognised people. Selecting NOBODY means every identity in the face gallery; selecting some narrows to those. Matched on the gallery id, so renaming a person does not break the rule. On Immediate delivery the name must already be known when an event is written — choose Immediate, grouped to wait for it.',
  },
  {
    id: 'plates',
    group: 'label',
    label: 'Known plates',
    valueType: 'plateMatcher',
    operator: 'fuzzyIn',
    appliesTo: ['immediate', 'track-end'],
    phase: 'P1',
    description:
      'Only vehicles whose plate was read. Selecting NO plate means any readable plate; listed plates are matched Levenshtein-tolerantly, because OCR noise makes an exact match useless.',
  },
  {
    id: 'identitiesExclude',
    group: 'label',
    label: 'Excluded faces',
    valueType: 'stringList',
    operator: 'notIn',
    appliesTo: ['immediate', 'track-end'],
    phase: 'P1',
    description:
      'Veto by identity (mirror of Known faces, same gallery ids). A subject nobody recognised passes — there is nothing to exclude.',
  },
  {
    id: 'minLabelConfidence',
    group: 'label',
    label: 'Minimum label confidence',
    valueType: 'number01',
    operator: 'gte',
    // Track-end only: object-event subjects do not carry the recognition
    // match confidence in P1 (see the condition's schema doc).
    appliesTo: ['track-end'],
    phase: 'P1',
    description:
      'Best identity/plate recognition match confidence [0,1] for the label the track carries at close (peak assigned-identity cosine / peak plate OCR score; the higher of the two when both were read). Distinct from detection confidence. Fails closed for a track that ended un-recognized.',
  },
  {
    id: 'minImportance',
    group: 'quality',
    label: 'Minimum importance',
    valueType: 'number01',
    operator: 'gte',
    // Track-end only: importance is scored at track close, so it does not
    // exist at immediate / object-event evaluation time (see the schema doc).
    appliesTo: ['track-end'],
    phase: 'P1',
    description:
      'Server-computed key-event importance [0,1]; track-end rules only (importance is scored at close). Fails when the record has none.',
  },
  {
    id: 'minDwellSeconds',
    group: 'quality',
    label: 'Minimum dwell (seconds)',
    valueType: 'number',
    operator: 'gte',
    // Track-end only: an object-event subject has no closed lifespan.
    appliesTo: ['track-end'],
    phase: 'P1',
    description: 'Track lifespan in seconds (lastSeen − firstSeen); track-end rules only.',
  },
  {
    id: 'source',
    group: 'scope',
    label: 'Detection source',
    valueType: 'sourceSelect',
    options: [
      { value: 'any', label: 'Any source' },
      { value: 'pipeline', label: 'Pipeline' },
      { value: 'onboard', label: 'Onboard (camera)' },
      { value: 'sensor', label: 'Sensor' },
      { value: 'audio', label: 'Audio marker' },
    ],
    operator: 'in',
    appliesTo: ['immediate', 'track-end', 'device-event', 'package-event'],
    phase: 'P1',
    description:
      'pipeline / onboard / sensor / audio; a record with no stamped source counts as pipeline.',
  },
  {
    id: 'deviceState',
    group: 'scope',
    label: 'Device state',
    valueType: 'deviceState',
    operator: 'in',
    appliesTo: ['immediate', 'track-end', 'device-event', 'package-event'],
    phase: 'P2',
    description:
      'Only fire while another device is in one of the chosen states — the alarm armed, a switch on, a contact closed. A state that cannot be read does NOT fire.',
  },
  {
    id: 'deviceReading',
    group: 'scope',
    label: 'Device reading',
    valueType: 'deviceReading',
    operator: 'in',
    appliesTo: ['immediate', 'track-end', 'device-event', 'package-event'],
    phase: 'P2',
    description:
      "Only fire while another device's number compares true — the rain rate above a floor, a temperature outside a band. A reading that cannot be read, or is stale, does NOT fire.",
  },
  {
    id: 'serviceValue',
    group: 'scope',
    label: 'Service value',
    valueType: 'serviceValue',
    operator: 'in',
    appliesTo: ['immediate', 'track-end', 'device-event', 'package-event', 'system-event'],
    phase: 'P3',
    description:
      'Only fire while a value of a service compares true: rain is expected, a calendar has an event now. The rule says what it does while the value is not known.',
  },
  {
    id: 'scene',
    group: 'scope',
    label: 'Scene state',
    valueType: 'scene',
    operator: 'in',
    // Every trigger a GATE can narrow — the same four `deviceState` carries.
    // Deliberately NOT `system-event`: a node leaving the cluster is not a fact
    // about what a camera can see, and gating it on a scene would make an
    // infrastructure alarm depend on a snapshot that is very likely the thing
    // that broke.
    appliesTo: ['immediate', 'track-end', 'device-event', 'package-event'],
    phase: 'P3',
    description: 'Only fire while a scene is matched or diverged.',
  },
  {
    id: 'sensorKinds',
    group: 'device',
    label: 'Sensor kinds',
    valueType: 'stringList',
    operator: 'in',
    appliesTo: ['device-event'],
    phase: 'P1',
    description:
      'Sensor/control taxonomy kinds (doorbell / contact / button / …) matched against the persisted device event.',
  },
  {
    id: 'eventTypeTokens',
    group: 'device',
    label: 'Event-type tokens',
    valueType: 'stringList',
    operator: 'in',
    appliesTo: ['device-event'],
    phase: 'P1',
    description:
      'Raw device event-type tokens (e.g. doorbell press / press_long) from the event-emitter slice; absent on doorbell-pulse / passive sensors.',
  },
  {
    id: 'sensorTransition',
    group: 'device',
    label: 'Notify when',
    valueType: 'sensorTransition',
    // `''` is the ABSENT state — both edges, what every earlier rule does.
    options: [
      {
        value: '',
        label: 'When it starts and when it finishes',
        hint: 'Every change: the alert itself, and the return to normal.',
      },
      {
        value: 'raised',
        label: 'Only when it starts',
        hint: 'Water detected, smoke, a contact or a lock opening — never the return to normal.',
      },
      {
        value: 'cleared',
        label: 'Only when it finishes',
        hint: 'Back to dry, smoke gone, a contact closing, a lock locking — never the alert itself.',
      },
    ],
    operator: 'in',
    appliesTo: ['device-event'],
    phase: 'P2',
    description:
      'Fire on one edge of a sensor, or only when a lock opens or locks. Offered only when every chosen sensor kind raises and clears; a sensor reading that cannot be placed still notifies, a lock that did not open or lock does not.',
  },
  {
    id: 'applianceCycle',
    group: 'device',
    label: 'Cycle floor',
    valueType: 'applianceCycle',
    operator: 'in',
    appliesTo: ['device-event'],
    phase: 'P2',
    description:
      'A finished appliance cycle shorter than a minimum duration, or using less than a minimum energy, is not announced. A cycle whose energy is unknown is never held back.',
  },
  {
    id: 'lockUsers',
    group: 'device',
    label: 'Operated by',
    valueType: 'lockUsers',
    operator: 'in',
    appliesTo: ['device-event'],
    phase: 'P2',
    description:
      'Fire only when the lock says one of these users operated it. An operation the lock did not attribute to anyone never matches. Offered with the lock sensor kind.',
  },
  {
    id: 'lockMethods',
    group: 'device',
    label: 'Operated with',
    valueType: 'lockMethods',
    operator: 'in',
    appliesTo: ['device-event'],
    phase: 'P2',
    description:
      'Fire only for these ways of operating the lock. An operation the lock did not attribute reads as unknown. Offered with the lock sensor kind.',
    options: [
      { value: 'pin', label: 'PIN code' },
      { value: 'rfid', label: 'Card or tag' },
      { value: 'fingerprint', label: 'Fingerprint' },
      { value: 'finger-vein', label: 'Finger vein' },
      { value: 'face', label: 'Face' },
      { value: 'biometric', label: 'Biometric' },
      { value: 'manual', label: 'By hand' },
      { value: 'remote', label: 'Remotely (app or hub)' },
      { value: 'auto', label: 'Automatically' },
      { value: 'schedule', label: 'By schedule' },
      { value: 'unknown', label: 'Unknown' },
    ],
  },
  {
    id: 'sensorDwell',
    group: 'device',
    label: 'Stays in a state',
    valueType: 'sensorDwell',
    operator: 'in',
    appliesTo: ['device-event'],
    phase: 'P2',
    description:
      'Fire when a sensor has stayed raised (open, wet, unlocked) or cleared for a set time, instead of on the change. Optionally say it again at an interval and tell when it ends. Exclusive with "Notify when"; not available on alarm rules.',
  },
  {
    id: 'packagePhase',
    group: 'package',
    label: 'Package phase',
    valueType: 'packagePhase',
    options: [
      { value: 'delivered', label: 'Delivered' },
      { value: 'picked-up', label: 'Picked up' },
      { value: 'both', label: 'Both' },
    ],
    operator: 'in',
    appliesTo: ['package-event'],
    phase: 'P1',
    description: 'Delivered / picked-up / both.',
  },
  {
    id: 'occupancy',
    group: 'occupancy',
    label: 'Occupancy',
    valueType: 'occupancy',
    operator: 'anyOf',
    appliesTo: ['device-event'],
    phase: 'P1',
    description:
      'ZoneAnalytics occupancy edge (optionally zone/class-scoped): count crosses the threshold and holds for sustainSeconds. Fail-closed on a missing snapshot.',
  },
  {
    id: 'audio',
    group: 'audio',
    label: 'Sound',
    valueType: 'audio',
    operator: 'anyOf',
    // Audio rides `immediate` — it has no delivery of its own (`event-intake`:
    // an `audio-window` subject is delivered immediate, like an object event).
    // Carrying the condition is what makes a rule an AUDIO rule: it then fires
    // ONLY on a confirmed sampling window, never on a detection or a track.
    appliesTo: ['immediate'],
    phase: 'P2',
    description:
      'Fires when at least hitPercent% of the samples in a samplingSeconds window are hits — a hit clears the dBFS floor AND carries one of the chosen sounds. Both filters are optional and independent, but naming NEITHER never matches: every sample would be a hit, so the engine refuses rather than notifying on silence. dBFS is negative-going (0 = full scale, -96 = silence).',
  },
  {
    id: 'customZones',
    group: 'zones',
    label: 'Custom zones',
    valueType: 'polygonDraw',
    operator: 'anyOf',
    appliesTo: ['immediate', 'track-end', 'package-event'],
    phase: 'P1',
    description: 'User-drawn polygons; a detection whose bbox overlaps any polygon matches.',
  },
  {
    id: 'schedule',
    group: 'schedule',
    label: 'Schedule',
    valueType: 'schedule',
    operator: 'withinSchedule',
    appliesTo: ['immediate', 'track-end', 'device-event', 'package-event', 'system-event'],
    phase: 'P1',
    description: 'Weekly activation windows (invertible); absent = always active.',
  },
]

// ── Delivery history (§3.2 / §4.2 getHistory) ───────────────────────

/**
 * The delivery lifecycle status of a history row — a straight read of the
 * durable outbox row's own status (single source of truth):
 *  - `pending` — enqueued, in-flight or retrying with backoff
 *  - `sent`    — delivered (terminal)
 *  - `dead`    — dead-lettered after exhausting retries / a permanent
 *                backend rejection / a deleted target (terminal; carries
 *                the failure `error`)
 *
 * P1 has no `suppressed-quiet-hours` / `snoozed` states — those ride the P2
 * user dimension (quiet hours / snooze) and are additive when they land.
 */
export const NcHistoryStatusSchema = z.enum(['pending', 'sent', 'dead'])
export type NcHistoryStatus = z.infer<typeof NcHistoryStatusSchema>

/** The evaluated record kind a history row descends from (one per trigger). */
export const NcHistoryRecordKindSchema = z.enum([
  'object-event',
  'track-end',
  'device-event',
  'package-event',
  'system-event',
])
export type NcHistoryRecordKind = z.infer<typeof NcHistoryRecordKindSchema>

/** Subject summary frozen on the row at fire time (survives rule/record edits). */
export const NcHistorySubjectSchema = z.object({
  className: z.string(),
  label: z.string().optional(),
  confidence: z.number().optional(),
  zones: z.array(z.string()),
  timestamp: z.number(),
  systemEvent: z
    .object({
      kind: NcSystemEventKindSchema,
      subject: z.string(),
      title: z.string(),
      body: z.string(),
      data: z.record(z.string(), z.unknown()),
    })
    .optional(),
})
export type NcHistorySubject = z.infer<typeof NcHistorySubjectSchema>

/**
 * One delivery-history row. This is a read-only VIEW over the durable
 * outbox row (single source of truth — the same row the drain loop drives;
 * NO second write path, so history can never drift from delivery state).
 * The §3.2 fields map directly: `ruleId`/`targetId`/`deviceId` are columns,
 * `eventRef` is `recordKind`+`recordId`, `timestamps` are `createdAt`
 * (fire) / `updatedAt` (last transition), `status` + `error` are the
 * lifecycle. `ruleName` + `subject` are the intent snapshot frozen at
 * enqueue. `userId?` (per-recipient history) is P2 — no user dimension in
 * P1 (admin scope only).
 */
/**
 * What a delivery attached, per file, as the SEND recorded it (planning#1289). The artefact index
 * answers only for files that still exist; this says what a file WAS once it is gone, and tells the
 * still from a crop. Order is the order shipped.
 */
export const NcHistoryAttachmentKindSchema = z.enum(['still', 'crop', 'gif', 'clip', 'audio'])
export type NcHistoryAttachmentKind = z.infer<typeof NcHistoryAttachmentKindSchema>
export const NcHistoryAttachmentSchema = z.object({
  kind: NcHistoryAttachmentKindSchema,
  /** Which crop a `crop` is, when the send knew it. */
  cropOf: z.enum(['person', 'face']).optional(),
  /** The artefact index id. Absent: the file shipped as bytes only because the hub could not store it. */
  artifactId: z.string().min(1).optional(),
})
export type NcHistoryAttachment = z.infer<typeof NcHistoryAttachmentSchema>

export const NcHistoryEntrySchema = z.object({
  /** Outbox row id — the stable dedup id `ruleId:dedupRef:targetId`. */
  id: z.string(),
  ruleId: z.string(),
  /** Rule name frozen at fire time (outlives a later rename / delete). */
  ruleName: z.string(),
  /** The rule urgency/trigger that produced this delivery. */
  delivery: NcDeliverySchema,
  targetId: z.string(),
  deviceId: z.number(),
  recordKind: NcHistoryRecordKindSchema,
  /** Event / track ref of the evaluated record (§3.2 `eventRef`). */
  recordId: z.string(),
  /** Present for track-scoped deliveries (object-event / track-end). */
  trackId: z.string().optional(),
  status: NcHistoryStatusSchema,
  /** Delivery attempts made so far. */
  attempts: z.number().int(),
  /** Fire time (outbox enqueue). */
  createdAt: z.number(),
  /** Last transition time (terminal for sent / dead). */
  updatedAt: z.number(),
  /** Failure detail — present on a `dead` row. */
  error: z.string().optional(),
  subject: NcHistorySubjectSchema,
  /**
   * The title and body actually sent, frozen at delivery. Absent on a row
   * still pending, a row suppressed before a notification was built, and a
   * row delivered before this field shipped.
   */
  title: z.string().optional(),
  body: z.string().optional(),
  /**
   * Ids of the artefacts (still, then gif, then clip) this row's successful
   * delivery indexed in the artefact library — a REFERENCE, never the bytes
   * (an artefact is often megabytes; this row is durable JSON rewritten on
   * every delivery attempt). Absent on a row still pending/dead, a row
   * delivered before this field shipped, or a wiring with no artefact index.
   *
   * Resolve one to a fetchable URL with `resolveArtifactUrl` — an id
   * outlives any one URL's TTL, so a caller mints a fresh link on demand
   * rather than trusting one frozen at delivery time. `resolveArtifactUrl`
   * also answers `null` for an id whose artefact has since expired past the
   * retained shelf's own age bound — the degrade a caller (the Home
   * Assistant export) must render as "no image right now", never as a
   * broken link.
   */
  artifactIds: z.array(z.string().min(1)).optional(),
  /**
   * Every file the delivery attached, with its kind, INCLUDING one the hub could not store (no
   * `artifactId`). Absent on a row delivered before this field shipped: its kinds are read from the
   * artefact library while the files exist, and a missing one has no kind.
   */
  attachments: z.array(NcHistoryAttachmentSchema).optional(),
  /**
   * When this row was folded into a group-window summary, the outbox id of
   * that one notification. Absent on a row that was sent as itself.
   */
  groupedInto: z.string().min(1).optional(),
  /**
   * Set on a row that was NOT sent because another rule's notification to the same recipient
   * covered it (planning#1481). The name is the winner's, frozen at the time.
   */
  replacedBy: z.object({ ruleId: z.string(), ruleName: z.string() }).optional(),
  /**
   * Set on a row that was NOT sent because its recipient stopped the notifications of the camera
   * it is about, for themselves (`setMyDeviceStop`, planning#1504).
   */
  stoppedByRecipient: z.literal(true).optional(),
  /**
   * On a row sent to a notifier group: the members left out because their own person stopped the
   * notifications of its camera (`setMyDeviceStop`). The others got it.
   */
  stoppedTargetIds: z.array(z.string()).readonly().optional(),
  /** The rule asked for a live view and this delivery went without it: why. */
  liveOmitted: NcLiveOmittedReasonSchema.optional(),
  /**
   * Set on a row that is NOT a rule delivery: a message posted to a notification group from
   * outside (`notification-groups.sendMessage`, planning#1259). It has no rule and no device
   * (`ruleId` is `group-post`, `deviceId` 0); `targetId` is the group's target.
   */
  groupPost: z
    .object({
      groupId: z.string(),
      groupName: z.string(),
      priority: z.number().int(),
      senderUserId: z.string(),
      /** Every member's outcome (a target id, not a user): the post is an administrator's to see. */
      members: z.array(
        z.object({
          targetId: z.string(),
          status: z.string(),
          reason: z.string().optional(),
        }),
      ),
    })
    .optional(),
})
export type NcHistoryEntry = z.infer<typeof NcHistoryEntrySchema>

/** `getHistory` default page size + hard ceiling (bounded output). */
export const NC_HISTORY_LIMIT_DEFAULT = 100
export const NC_HISTORY_LIMIT_MAX = 500

/**
 * Query filter for `getHistory` (spec §4.2). Every field is a narrowing
 * AND; absent = unbounded on that axis. `since`/`until` bound the fire time
 * (`createdAt`, epoch ms, inclusive). `limit` is clamped to
 * {@link NC_HISTORY_LIMIT_MAX}. `userId` (per-recipient filtering) is P2.
 */
export const NcHistoryFilterSchema = z.object({
  ruleId: z.string().optional(),
  deviceId: z.number().optional(),
  status: NcHistoryStatusSchema.optional(),
  /**
   * Only the deliveries about one of these tracks (a track-scoped row's `trackId`). Needs `deviceId`;
   * group posts are not part of such an answer. A read that fails FAILS the call.
   */
  trackIds: z.array(z.string().min(1)).min(1).max(200).optional(),
  since: z.number().optional(),
  until: z.number().optional(),
  limit: z.number().int().min(1).max(NC_HISTORY_LIMIT_MAX).default(NC_HISTORY_LIMIT_DEFAULT),
})
export type NcHistoryFilter = z.infer<typeof NcHistoryFilterSchema>

// ── A person's own notification history (`notification-own-history`) ─────────────

/** `getOwnHistory` default page size + hard ceiling (a watch draws a short list). */
export const NC_OWN_HISTORY_LIMIT_DEFAULT = 20
export const NC_OWN_HISTORY_LIMIT_MAX = 50
/** The longest search text. */
export const NC_OWN_HISTORY_SEARCH_MAX = 200

/** One media item of a notification the person was sent. */
export const NcOwnHistoryMediaSchema = z.object({
  kind: z.enum(['still', 'crop', 'gif', 'clip', 'audio']),
  /** Which crop a `crop` is, when the send knew it. */
  cropOf: z.enum(['person', 'face']).optional(),
  /** `artifact:<id>`. */
  ref: z.string().min(1),
})
export type NcOwnHistoryMedia = z.infer<typeof NcOwnHistoryMediaSchema>

/**
 * One notification the calling person was SENT, as a small surface draws it. `id` is a stable
 * opaque keyed digest of the notification's identity (its rule and dedup reference, NOT its
 * target): `own_` + 22 base64url characters, one per notification however many of the person's
 * devices it reached, the same for the row's whole life and never the internal id. `ref` is the
 * delivery's `dlv_` reference (what live / controls / action paths take), present only while the
 * hub still holds the delivery. `thumbnail` is the `artifact:<id>` reference of its first still
 * and `media` lists every item, both kept with the person's copy — never bytes.
 *
 * There is no subtitle: no notification carries one.
 */
export const NcOwnHistoryEntrySchema = z.object({
  id: z.string(),
  ref: z.string().optional(),
  /** Fire time, epoch ms. */
  at: z.number(),
  title: z.string(),
  body: z.string(),
  /** The camera or device the notification is about; absent for a system notification. */
  deviceId: z.number().optional(),
  kind: NcHistoryRecordKindSchema,
  thumbnail: z.string().optional(),
  /** Has the person read it. Absent = the answer comes from a hub that keeps no read state. */
  read: z.boolean().optional(),
  /** Priority 5 on the rule that sent it. */
  critical: z.boolean().optional(),
  /** The rule's priority, 1 (lowest) to 5. */
  priority: z.number().int().min(1).max(5).optional(),
  /** The notifier group it reached the person through; absent when it came to them directly. */
  group: z.object({ id: z.string().min(1), name: z.string() }).optional(),
  ruleName: z.string().optional(),
  trackId: z.string().min(1).optional(),
  /** Every media item the delivery named, as `artifact:<id>` references (never bytes). */
  media: z.array(NcOwnHistoryMediaSchema).optional(),
})
export type NcOwnHistoryEntry = z.infer<typeof NcOwnHistoryEntrySchema>

export const NcOwnHistoryResultSchema = z.discriminatedUnion('unchanged', [
  z.object({
    unchanged: z.literal(false),
    /** What the client sends back as `ifChangedSince`. Opaque. */
    revision: z.string(),
    /** Newest first. */
    entries: z.array(NcOwnHistoryEntrySchema),
    /** Pass it back as `cursor` for the next, older page; absent when the history is read to its end. Opaque: it names a row by the same keyed digest as `id`, never by an internal id. */
    nextCursor: z.string().optional(),
  }),
  z.object({ unchanged: z.literal(true) }),
])
export type NcOwnHistoryResult = z.infer<typeof NcOwnHistoryResultSchema>

// ── Last run per rule (getRuleLastRuns) ─────────────────────────────

/**
 * The newest delivery row of ONE rule — the "Last run" of a rules table.
 *
 * A projection of the same outbox rows `getHistory` returns, so it records
 * DELIVERIES only: a throttled or unmatched evaluation never produced a row
 * and is not a run here. When one fire reached several targets (several rows
 * at the same `lastAt`), `status` is the least successful of them
 * (`dead` > `pending` > `sent`): "the last run delivered" must be true for
 * every target it names.
 */
export const NcRuleLastRunSchema = z.object({
  ruleId: z.string(),
  /** Fire time of the newest row (`createdAt`, epoch ms). */
  lastAt: z.number(),
  status: NcHistoryStatusSchema,
  /** The camera/device of that row (a digest row files under its first camera). */
  deviceId: z.number(),
})
export type NcRuleLastRun = z.infer<typeof NcRuleLastRunSchema>

/**
 * Every rule's last run, in one answer.
 *
 * A rule ABSENT from `runs` produced no delivery inside `horizonMs` — how far
 * back this answer looked, in ms before the hub's now. It is the outbox prune
 * window (7 days by default, operator-configurable), NARROWED when the read hit
 * its row bound: the answer never claims a window it did not read. `null` means
 * the operator keeps the outbox forever AND the read reached its end, so absent
 * means "never on record". A UI derives its "not in the last N days" from this
 * value, never from a constant — and only when the call ANSWERED (D315).
 */
export const NcRuleLastRunsSchema = z.object({
  runs: z.array(NcRuleLastRunSchema),
  horizonMs: z.number().nonnegative().nullable(),
  /**
   * The rules whose runs this caller is not told of (personal, with a service condition, somebody
   * else's). Absent from `runs` then says nothing: never word it as "did not run".
   */
  withheld: z.array(z.string()).optional(),
})
export type NcRuleLastRuns = z.infer<typeof NcRuleLastRunsSchema>

// ── Snooze ──────────────────────────────────────────────────────────

/**
 * What a snooze covers. Broader scopes win when several overlap, so one window
 * leaves ONE digest rather than a rule snooze and a whole-feed snooze both
 * summarising the same silence.
 */
export const NcSnoozeScopeSchema = z.enum(['rule', 'device', 'all'])
export type NcSnoozeScope = z.infer<typeof NcSnoozeScopeSchema>

/** Bounds of a snooze payload filter. */
export const NC_SNOOZE_PAYLOAD_MATCH_MAX_KEYS = 8
export const NC_SNOOZE_PAYLOAD_KEY_MAX = 64
export const NC_SNOOZE_PAYLOAD_VALUE_MAX = 200

/**
 * An addon-event payload filter: `{ series: 'X' }` silences only the events whose
 * frozen payload carries `series` = `X`. Exact match, case-insensitive, AND across
 * keys. Meaningful ONLY for an `addon-event` subject (addon events carry no
 * device); every other subject is never matched by a filtered window.
 */
export const NcSnoozePayloadMatchSchema = z
  .record(
    z.string().min(1).max(NC_SNOOZE_PAYLOAD_KEY_MAX),
    z.string().min(1).max(NC_SNOOZE_PAYLOAD_VALUE_MAX),
  )
  .refine(
    (m) => {
      const n = Object.keys(m).length
      return n >= 1 && n <= NC_SNOOZE_PAYLOAD_MATCH_MAX_KEYS
    },
    {
      message: `payloadMatch needs 1 to ${NC_SNOOZE_PAYLOAD_MATCH_MAX_KEYS} keys`,
    },
  )
export type NcSnoozePayloadMatch = z.infer<typeof NcSnoozePayloadMatchSchema>

/**
 * Client-authored snooze. The server stamps `userId`, `startedAt` and
 * `expiresAt` — a DURATION is sent rather than an instant so a client with a
 * skewed clock cannot author a window that is already over, or never ends.
 */
export const NcSnoozeInputSchema = z.object({
  scope: NcSnoozeScopeSchema,
  /** Required when `scope: 'rule'` — a scoped snooze with no id matches
   *  NOTHING rather than degrading to "everything". */
  ruleId: z.string().optional(),
  /** Required when `scope: 'device'`. */
  deviceId: z.number().int().optional(),
  /**
   * Narrow the window to these subject classes — "the cat, not the person".
   *
   * ORTHOGONAL to `scope`, deliberately, and absent means EVERY class: that is
   * what every window authored before this field meant, so no persisted row
   * changes meaning and no client has to learn anything to keep working.
   *
   * It is what makes the window's real key `(deviceId, classes[])` and lets it
   * cross rules (D133): the operator points at a camera and a kind of thing,
   * not at whichever of their four rules happened to produce the notification
   * they are dismissing.
   */
  classes: z.array(z.string().min(1)).min(1).optional(),
  /**
   * Silence ONE value of an addon event's payload ("series X"). Valid only on a
   * `rule` or `all` window — addon events carry no device, so a `device` window
   * could never apply and is rejected at create time, as is a rule window whose
   * rule does not listen to addon events. Absent = no payload narrowing.
   */
  payloadMatch: NcSnoozePayloadMatchSchema.optional(),
  durationMinutes: z.number().int().min(1).max(NC_SNOOZE_MAX_MINUTES),
  /**
   * Silence this for EVERY recipient, not just the caller. Permission is
   * checked server-side (the rule's `snoozeAllowGlobal`, or admin for the
   * broader scopes). Absent = personal.
   */
  global: z.boolean().optional(),
  /**
   * Deliver a summary of what was suppressed when the window ends. Absent =
   * ON: someone silencing a nuisance camera wants it off, someone silencing a
   * SECURITY camera wants to know what they missed, and choosing "off" for
   * everybody is how a snooze becomes an outage. Resolved to a concrete
   * boolean by the server at create time — never left to a Zod default, which
   * does not run on the addon cap path.
   */
  summary: z.boolean().optional(),
})
export type NcSnoozeInput = z.infer<typeof NcSnoozeInputSchema>

/** A persisted snooze window. */
export const NcSnoozeSchema = z.object({
  id: z.string(),
  /** Who set it. Also who it silences, unless `global`. */
  userId: z.string(),
  scope: NcSnoozeScopeSchema,
  ruleId: z.string().optional(),
  deviceId: z.number().int().optional(),
  /** Subject classes this window covers. ABSENT = every class — see
   *  {@link NcSnoozeInputSchema.shape.classes}. Lives in the JSON blob and has
   *  no SQLite column: nothing queries a window by class. */
  classes: z.array(z.string().min(1)).min(1).optional(),
  /** Addon-event payload filter — see {@link NcSnoozeInputSchema.shape.payloadMatch}.
   *  Lives in the JSON blob and has no SQLite column. */
  payloadMatch: NcSnoozePayloadMatchSchema.optional(),
  startedAt: z.number(),
  /** Exclusive: at exactly this instant the snooze is over. Expiry is a
   *  COMPARISON, not a job — no sweeper can leave the operator silenced. */
  expiresAt: z.number(),
  global: z.boolean(),
  summary: z.boolean(),
  /** When the end-of-window digest went out. Absent = not sent (yet, or the
   *  window has not closed, or `summary` is false). */
  digestSentAt: z.number().optional(),
})
export type NcSnooze = z.infer<typeof NcSnoozeSchema>

// ── A row of a list: silence its device, or take it out of the rule (D1352) ──

/**
 * How long a person may silence ONE device from a row of a list: a day or a week. Longer than a
 * button's window ({@link NC_SNOOZE_MAX_MINUTES}) on purpose, and still bounded: it ends by the
 * clock like every other window.
 */
export const NC_ROW_SILENCE_MINUTES = [1440, 10080] as const
export const NcRowSilenceMinutesSchema = z.union([z.literal(1440), z.literal(10080)])

/** The delivery a row belongs to (the opaque reference the notification carries) and its device. */
export const NcRowDeviceInputSchema = z.object({
  n: z.string().min(1).max(512),
  deviceId: z.number().int().positive(),
})
export type NcRowDeviceInput = z.infer<typeof NcRowDeviceInputSchema>

export const NcRowSilenceInputSchema = NcRowDeviceInputSchema.extend({
  minutes: NcRowSilenceMinutesSchema,
})
export type NcRowSilenceInput = z.infer<typeof NcRowSilenceInputSchema>

/**
 * Why a row action did nothing. Closed: a new cause is a new member.
 *
 * | reason | meaning |
 * | --- | --- |
 * | `unknown-notification` | the reference names no delivery |
 * | `expired` | the delivery is too old to act on |
 * | `not-allowed` | the delivery was not sent to the caller, or the device is not theirs to see |
 * | `not-listed` | the delivery does not name this device |
 * | `alarm-rule` | the rule is an alarm rule: nothing silences it |
 * | `rule-gone` | the rule no longer exists |
 * | `unsupported-rule` | the rule has no device list of this kind |
 * | `already-out` | the rule does not speak of the device any more |
 * | `last-device` | it is the only device the rule listens to: switch the rule off instead |
 * | `rule-changed` | the rule was edited after the change: nothing is put back |
 * | `not-excluded` | the rule does not exclude the device |
 */
export const NC_ROW_ACTION_REFUSALS = [
  'unknown-notification',
  'expired',
  'not-allowed',
  'not-listed',
  'alarm-rule',
  'rule-gone',
  'unsupported-rule',
  'already-out',
  'last-device',
  'rule-changed',
  'not-excluded',
] as const
export const NcRowActionRefusalSchema = z.enum(NC_ROW_ACTION_REFUSALS)
export type NcRowActionRefusal = z.infer<typeof NcRowActionRefusalSchema>

const NcRowActionRefusedSchema = z.object({
  ok: z.literal(false),
  reason: NcRowActionRefusalSchema,
})

export const NcRowSilenceResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), snooze: NcSnoozeSchema }),
  NcRowActionRefusedSchema,
])
export type NcRowSilenceResult = z.infer<typeof NcRowSilenceResultSchema>

/**
 * How a device leaves a rule: out of the list of devices the rule listens to, or into the list of
 * devices it ignores (a rule that listens to every device, or already ignores some).
 */
export const NcRuleDeviceChangeSchema = z.enum(['removed-from-included', 'added-to-excluded'])
export type NcRuleDeviceChange = z.infer<typeof NcRuleDeviceChangeSchema>

const NcRuleNameRefSchema = z.object({ ruleId: z.string(), ruleName: z.string() })

/** What taking a device out of a rule would do, read before it is confirmed. */
export const NcRowDeviceRemovalPreviewSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    ruleId: z.string(),
    ruleName: z.string(),
    change: NcRuleDeviceChangeSchema,
    /** The event kinds of the rule that will no longer arrive for this device. */
    kinds: z.array(NcSystemEventKindSchema),
    /** The other enabled rules that still speak of the device. */
    otherRules: z.array(NcRuleNameRefSchema),
  }),
  NcRowActionRefusedSchema,
])
export type NcRowDeviceRemovalPreview = z.infer<typeof NcRowDeviceRemovalPreviewSchema>

/**
 * What puts a rule's list back exactly as it was. It is honoured only while the rule still reads
 * as the change left it (`ruleUpdatedAt`).
 */
export const NcRuleDeviceChangeUndoSchema = z.object({
  ruleId: z.string(),
  deviceId: z.number().int().positive(),
  change: NcRuleDeviceChangeSchema,
  /** Where the device stood in the list it was removed from. */
  position: z.number().int().nonnegative().optional(),
  ruleUpdatedAt: z.number(),
})
export type NcRuleDeviceChangeUndo = z.infer<typeof NcRuleDeviceChangeUndoSchema>

export const NcRowDeviceRemovalResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    ruleId: z.string(),
    ruleName: z.string(),
    change: NcRuleDeviceChangeSchema,
    undo: NcRuleDeviceChangeUndoSchema,
  }),
  NcRowActionRefusedSchema,
])
export type NcRowDeviceRemovalResult = z.infer<typeof NcRowDeviceRemovalResultSchema>

export const NcRuleDeviceRestoreResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), ruleId: z.string() }),
  NcRowActionRefusedSchema,
])
export type NcRuleDeviceRestoreResult = z.infer<typeof NcRuleDeviceRestoreResultSchema>

/** One rule that does not speak of every device: the ones it ignores, or the only ones it hears. */
export const NcRuleDeviceScopeSchema = z.object({
  ruleId: z.string(),
  ruleName: z.string(),
  enabled: z.boolean(),
  kinds: z.array(NcSystemEventKindSchema),
  excludedDeviceIds: z.array(z.number().int()),
  /** Absent = the rule listens to every device it does not ignore. */
  onlyDeviceIds: z.array(z.number().int()).optional(),
})
export type NcRuleDeviceScope = z.infer<typeof NcRuleDeviceScopeSchema>

/** One line of an end-of-window digest: what one rule hid on one camera. */
export const NcSnoozeSuppressedSchema = z.object({
  snoozeId: z.string(),
  targetId: z.string(),
  ruleId: z.string(),
  ruleName: z.string(),
  /** ABSENT when the hidden notification has no device (an addon event) — never
   *  `0` for "unknown" (D393). */
  deviceId: z.number().int().optional(),
  /** How many notifications this snooze hid for that pair. */
  count: z.number().int(),
  firstAt: z.number(),
  lastAt: z.number(),
})
export type NcSnoozeSuppressed = z.infer<typeof NcSnoozeSuppressedSchema>

// ── Alarm panel configuration ───────────────────────────────────────

/** The bounds every alarm delay field carries — settings, per-mode overrides, both editors. */
export const NC_ALARM_DELAY_MAX_SEC = 600
export const NC_ALARM_TRIGGERED_MAX_SEC = 3600
/** At most this many ids on one mode's non-blocking list. */
export const NC_ALARM_NONBLOCKING_MAX = 200
const NcAlarmDelaySecSchema = z.number().int().min(0).max(NC_ALARM_DELAY_MAX_SEC)
const NcAlarmTriggeredSecSchema = z.number().int().min(0).max(NC_ALARM_TRIGGERED_MAX_SEC)

/** Anything keyed by an arm mode — a non-blocking list, a delays entry, an edit. */
interface NcAlarmModeKeyed {
  readonly mode: AlarmArmMode
}
const uniqueModes = (entries: readonly NcAlarmModeKeyed[]): boolean =>
  new Set(entries.map((e) => e.mode)).size === entries.length

/**
 * What the panel does when a bounded triggered window ends.
 * - `rearmAfter` — return to the armed mode
 * - `disableAfter` — auto-disarm
 * - `doNothing` — stay triggered until a human disarms
 */
export const NcAlarmPostTriggeredActionSchema = z.enum(['rearmAfter', 'disableAfter', 'doNothing'])
export type NcAlarmPostTriggeredAction = z.infer<typeof NcAlarmPostTriggeredActionSchema>

/** One mode's OVERRIDES. An absent field inherits the global value (D697). */
export const NcAlarmModeDelaysSchema = z.object({
  mode: AlarmArmModeSchema,
  exitDelaySec: NcAlarmDelaySecSchema.optional(),
  entryDelaySec: NcAlarmDelaySecSchema.optional(),
  /**
   * Duration of `triggered` before {@link postTriggeredAction}. Kept as the
   * historical field name so older clients still read/write a number.
   */
  triggeredDurationSec: NcAlarmTriggeredSecSchema.optional(),
  postTriggeredAction: NcAlarmPostTriggeredActionSchema.optional(),
  /**
   * When this mode may be armed. Absent / null = always allowed (same as a
   * rule with no `schedule`). Evaluated with {@link isScheduleActive}.
   */
  schedule: NcScheduleSchema.optional(),
  /**
   * D706: while this mode's ENTRY DELAY runs, do the alarm rules' own pushes go out (as an
   * intrusion naming the locations)? Absent = false — the entry-delay notification is the
   * only one, and the matches ride the triggered notification's mosaic (D705).
   */
  notifyDuringEntryDelay: z.boolean().optional(),
  /**
   * D706: notify "watched again" when a sensor this arm bypassed closes and opens again.
   * Absent = false (logged, not sent). Even when true it is not sent when that same sensor
   * is the one that starts the entry delay — the entry-delay notification already names it.
   */
  notifySensorRewatched: z.boolean().optional(),
  /**
   * D735: notify "ignored" when a sensor this arm bypassed really MOVED while armed (its own
   * change time is after the arm) and set nothing off. Absent = false (logged, not sent). A
   * re-sync, a recovery from `unavailable` or a duplicate is never announced, switch or not.
   */
  notifySensorIgnored: z.boolean().optional(),
})
export type NcAlarmModeDelays = z.infer<typeof NcAlarmModeDelaysSchema>

const NcAlarmModeDelaysListSchema = z.array(NcAlarmModeDelaysSchema).max(8).refine(uniqueModes, {
  message: 'modeDelays: at most one entry per arm mode',
})

/**
 * One mode's EDIT in a patch: a number sets the override, `null` removes it (the mode inherits
 * again), an absent field leaves it alone. Per field, so two editors changing two different
 * delays of one mode never undo each other.
 */
export const NcAlarmModeDelaysEditSchema = z.object({
  mode: AlarmArmModeSchema,
  exitDelaySec: NcAlarmDelaySecSchema.nullable().optional(),
  entryDelaySec: NcAlarmDelaySecSchema.nullable().optional(),
  triggeredDurationSec: NcAlarmTriggeredSecSchema.nullable().optional(),
  postTriggeredAction: NcAlarmPostTriggeredActionSchema.nullable().optional(),
  /** Set a schedule, or `null` to clear (mode always allowed again). */
  schedule: NcScheduleSchema.nullable().optional(),
  /** D706: set the switch, or `null` to clear it (back to the default, false). */
  notifyDuringEntryDelay: z.boolean().nullable().optional(),
  /** D706: set the switch, or `null` to clear it (back to the default, false). */
  notifySensorRewatched: z.boolean().nullable().optional(),
  /** D735: set the switch, or `null` to clear it (back to the default, false). */
  notifySensorIgnored: z.boolean().nullable().optional(),
})
export type NcAlarmModeDelaysEdit = z.infer<typeof NcAlarmModeDelaysEditSchema>

const NcAlarmModeDelaysEditListSchema = z
  .array(NcAlarmModeDelaysEditSchema)
  .max(8)
  .refine(uniqueModes, {
    message: 'modeDelays: at most one edit per arm mode',
  })

/** One switch of the alarm table: put ONE device on, or take it off, ONE mode's list. */
export const NcAlarmNonBlockingEditSchema = z.object({
  mode: AlarmArmModeSchema,
  deviceId: z.number().int().positive(),
  /** true = on the list (may be open, does not block); false = off the list (blocks). */
  nonBlocking: z.boolean(),
})
export type NcAlarmNonBlockingEdit = z.infer<typeof NcAlarmNonBlockingEditSchema>

/**
 * Controllable openings: opt IN to blocking (default is do not block). Contacts
 * keep using {@link NcAlarmNonBlockingEditSchema}.
 */
export const NcAlarmBlockingEditSchema = z.object({
  mode: AlarmArmModeSchema,
  deviceId: z.number().int().positive(),
  /** true = on the list (blocks when open); false = off the list (default). */
  blocking: z.boolean(),
})
export type NcAlarmBlockingEdit = z.infer<typeof NcAlarmBlockingEditSchema>

/**
 * Controllable openings: opt OUT of secure-on-arm (default is secure ON —
 * close / lock / turn off when this mode arms).
 */
export const NcAlarmSecureOnArmEditSchema = z.object({
  mode: AlarmArmModeSchema,
  deviceId: z.number().int().positive(),
  /** true = secure on arm (default); false = do not actuate on arm. */
  secureOnArm: z.boolean(),
})
export type NcAlarmSecureOnArmEdit = z.infer<typeof NcAlarmSecureOnArmEditSchema>

/**
 * How often an armed mode may lock a lock again on its own, in minutes. The floor is a
 * battery question: a cycle runs the motor, and most locks run on batteries.
 */
export const NC_ALARM_RELOCK_MIN_MINUTES = 15
export const NC_ALARM_RELOCK_MAX_MINUTES = 1440

const NcAlarmRelockMinutesSchema = z
  .number()
  .int()
  .min(NC_ALARM_RELOCK_MIN_MINUTES)
  .max(NC_ALARM_RELOCK_MAX_MINUTES)

/** One lock the armed mode locks again every `minutes`. */
export const NcAlarmRelockSchema = z.object({
  deviceId: z.number().int().positive(),
  minutes: NcAlarmRelockMinutesSchema,
})
export type NcAlarmRelock = z.infer<typeof NcAlarmRelockSchema>

/** One arm mode's locks with an interval. A lock that is not here has none (the default). */
export const NcAlarmModeRelocksSchema = z.object({
  mode: AlarmArmModeSchema,
  locks: z.array(NcAlarmRelockSchema).max(NC_ALARM_NONBLOCKING_MAX),
})
export type NcAlarmModeRelocks = z.infer<typeof NcAlarmModeRelocksSchema>

/** Set ONE lock's interval in ONE mode, or `null` to turn it off. */
export const NcAlarmRelockEveryEditSchema = z.object({
  mode: AlarmArmModeSchema,
  deviceId: z.number().int().positive(),
  minutes: NcAlarmRelockMinutesSchema.nullable(),
})
export type NcAlarmRelockEveryEdit = z.infer<typeof NcAlarmRelockEveryEditSchema>

const NcAlarmRelockEveryListSchema = z
  .array(NcAlarmModeRelocksSchema)
  .max(8)
  .refine(uniqueModes, { message: 'relockEvery: at most one list per arm mode' })

/**
 * One arm mode's device-id list (non-blocking, blocking, or secure-on-arm-off).
 */
export const NcAlarmModeDeviceListSchema = z.object({
  mode: AlarmArmModeSchema,
  deviceIds: z.array(z.number().int()).max(NC_ALARM_NONBLOCKING_MAX),
})
export type NcAlarmModeDeviceList = z.infer<typeof NcAlarmModeDeviceListSchema>

/**
 * One arm mode's non-blocking list: devices that may be open when that mode
 * arms, without the arm being refused.
 */
export const NcAlarmNonBlockingSchema = NcAlarmModeDeviceListSchema
export type NcAlarmNonBlocking = z.infer<typeof NcAlarmNonBlockingSchema>

/** Controllable devices that DO block when open (opt-in; default empty). */
export const NcAlarmBlockingSchema = NcAlarmModeDeviceListSchema
export type NcAlarmBlocking = z.infer<typeof NcAlarmBlockingSchema>

/**
 * Controllable devices that do NOT secure on arm (opt-out; default empty =
 * every controllable secures).
 */
export const NcAlarmSecureOnArmOffSchema = NcAlarmModeDeviceListSchema
export type NcAlarmSecureOnArmOff = z.infer<typeof NcAlarmSecureOnArmOffSchema>

/**
 * The per-mode lists, at most one per mode. Two lists for one mode have no
 * meaning a reader could agree on (union? the last one?), so they are refused
 * at the boundary rather than interpreted.
 */
const NcAlarmNonBlockingListSchema = z.array(NcAlarmNonBlockingSchema).max(8).refine(uniqueModes, {
  message: 'nonBlocking: at most one list per arm mode',
})

const NcAlarmBlockingListSchema = z
  .array(NcAlarmBlockingSchema)
  .max(8)
  .refine(uniqueModes, { message: 'blocking: at most one list per arm mode' })

const NcAlarmSecureOnArmOffListSchema = z
  .array(NcAlarmSecureOnArmOffSchema)
  .max(8)
  .refine(uniqueModes, {
    message: 'secureOnArmOff: at most one list per arm mode',
  })

/**
 * The three durations — global, and per mode since D697 — the panel's state
 * machine runs on, who hears about its transitions, and which openings each mode tolerates.
 *
 * They live on the NOTIFICATION-RULES cap, not on `alarm-panel`, on purpose:
 * `alarm-panel` is `deviceNative` and its other provider mirrors somebody
 * else's panel, which has its own delays and no way to be told these. This is
 * configuration of the panel Dominevo owns, and the Notification Center owns
 * that panel.
 */
export const NcAlarmSettingsSchema = z.object({
  /** Grace period between arming and the mode taking effect. 0 = immediate. */
  exitDelaySec: NcAlarmDelaySecSchema,
  /** Grace period between a trigger and the alarm firing. 0 = immediate. */
  entryDelaySec: NcAlarmDelaySecSchema,
  /**
   * How long `triggered` lasts before {@link postTriggeredAction} runs.
   * Ignored when the action is `doNothing`. Historical name kept so older
   * clients still round-trip a number.
   */
  triggeredDurationSec: NcAlarmTriggeredSecSchema,
  /**
   * What happens when the triggered window ends. Absent on a blob older than
   * this field → derived from {@link triggeredDurationSec} (`>0` ⇒ rearmAfter,
   * else doNothing).
   */
  postTriggeredAction: NcAlarmPostTriggeredActionSchema.optional(),
  /**
   * Deprecated by D630 — every transition is announced. Parsed, never read;
   * remove after one release. Optional so an older admin's patch (which still
   * sends it) parses rather than failing the whole save.
   */
  announceArm: z.boolean().optional(),
  /**
   * Target ids from `notification-output`: every alarm transition goes here.
   *
   * Explicit rather than "everyone": an alarm announcement is a household
   * message, and broadcasting it to every configured endpoint (including a
   * webhook wired to something else) is not a default anybody would choose.
   * Empty sends nothing, and the server logs that — silence must be
   * attributable.
   */
  announceTargets: z.array(z.string().min(1)).max(16),
  /**
   * Per arm mode, the covered devices whose being OPEN does not refuse the
   * arm (a window left ajar for the cat under `home`, say). At most one entry
   * per mode is meaningful. Defaulted to `[]` so a blob stored before D630
   * parses as "every opening blocks" — the behaviour it was written under.
   * Contacts use this list; controllable openings use {@link blocking} instead
   * (default: do not block).
   */
  nonBlocking: NcAlarmNonBlockingListSchema.default([]),
  /**
   * Per arm mode, controllable openings that DO refuse the arm when open.
   * Default `[]` = none block (secure-on-arm closes them instead). Absent on a
   * blob older than this field — read as empty.
   */
  blocking: NcAlarmBlockingListSchema.default([]),
  /**
   * Per arm mode, controllable openings that must NOT be actuated on arm.
   * Default `[]` = every controllable secures (close / lock / off). Absent on
   * an older blob — read as empty (secure ON).
   */
  secureOnArmOff: NcAlarmSecureOnArmOffListSchema.default([]),
  /**
   * Per arm mode, the locks that are locked again at an interval while the mode is armed, if
   * they read unlocked then (D1296). Applies only to a lock the mode secures on arm; every such
   * lock is locked again after each opening whether or not it is here. Absent = no lock has an
   * interval.
   */
  relockEvery: NcAlarmRelockEveryListSchema.optional(),
  /**
   * Per arm mode, the delays that mode OVERRIDES (D697). A mode with no entry, or an entry
   * without a field, uses the global value above — so `[]`, the default, is exactly the
   * behaviour of a blob stored before this field existed. Read through `resolveModeDelays`.
   */
  modeDelays: NcAlarmModeDelaysListSchema.default([]),
})
export type NcAlarmSettings = z.infer<typeof NcAlarmSettingsSchema>

/**
 * One named alarm configuration profile — a full {@link NcAlarmSettings} blob
 * (memberships including secure-on-arm, delays, announce targets). The id is
 * assigned by the server; clients show the name.
 */
export const NcAlarmProfileMetaSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(64),
  /** The seeded Default profile — cannot be deleted. */
  isDefault: z.boolean(),
})
export type NcAlarmProfileMeta = z.infer<typeof NcAlarmProfileMetaSchema>

/**
 * Profiles ride on {@link NcAlarmConfig}: one globally active profile, whose
 * settings are what arm decisions and `settings` already expose. Switching
 * active applies that profile's blob onto the panel.
 */
export const NcAlarmProfilesViewSchema = z.object({
  activeId: z.string().min(1),
  items: z.array(NcAlarmProfileMetaSchema).min(1),
})
export type NcAlarmProfilesView = z.infer<typeof NcAlarmProfilesViewSchema>

export const NcAlarmCreateProfileInputSchema = z.object({
  name: z.string().min(1).max(64),
  /**
   * Omit / undefined → system defaults (empty memberships, stock delays).
   * Set → clone that profile's settings.
   */
  cloneFromId: z.string().min(1).max(64).optional(),
})
export type NcAlarmCreateProfileInput = z.infer<typeof NcAlarmCreateProfileInputSchema>

export const NcAlarmRenameProfileInputSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().min(1).max(64),
})
export type NcAlarmRenameProfileInput = z.infer<typeof NcAlarmRenameProfileInputSchema>

export const NcAlarmProfileIdInputSchema = z.object({
  id: z.string().min(1).max(64),
})
export type NcAlarmProfileIdInput = z.infer<typeof NcAlarmProfileIdInputSchema>

/**
 * Every field optional — a tab edits one control at a time.
 *
 * List fields and `modeDelays` are re-declared WITHOUT their defaults:
 * `.partial()` does not remove an inner `.default()`, so a patch that never
 * named the field would parse to `[]` and wipe every mode's list on an
 * unrelated edit (the same trap {@link NcRulePatchSchema} documents). Here
 * `modeDelays` means EDITS, not the stored overrides.
 */
export const NcAlarmSettingsPatchSchema = NcAlarmSettingsSchema.extend({
  nonBlocking: NcAlarmNonBlockingListSchema,
  blocking: NcAlarmBlockingListSchema,
  secureOnArmOff: NcAlarmSecureOnArmOffListSchema,
  /** Per-mode, per-field edits — NOT the whole list (see NcAlarmModeDelaysEditSchema). */
  modeDelays: NcAlarmModeDelaysEditListSchema,
  /** ONE membership change; the panel applies it to the list it holds at its turn. */
  nonBlockingEdit: NcAlarmNonBlockingEditSchema,
  blockingEdit: NcAlarmBlockingEditSchema,
  secureOnArmEdit: NcAlarmSecureOnArmEditSchema,
  relockEveryEdit: NcAlarmRelockEveryEditSchema,
})
  .partial()
  .refine((p) => p.nonBlocking === undefined || p.nonBlockingEdit === undefined, {
    message: 'nonBlocking and nonBlockingEdit are exclusive — send the whole lists or one edit',
  })
  .refine((p) => p.blocking === undefined || p.blockingEdit === undefined, {
    message: 'blocking and blockingEdit are exclusive — send the whole lists or one edit',
  })
  .refine((p) => p.secureOnArmOff === undefined || p.secureOnArmEdit === undefined, {
    message: 'secureOnArmOff and secureOnArmEdit are exclusive — send the whole lists or one edit',
  })
  .refine((p) => p.relockEvery === undefined || p.relockEveryEdit === undefined, {
    message: 'relockEvery and relockEveryEdit are exclusive — send the whole lists or one edit',
  })
export type NcAlarmSettingsPatch = z.infer<typeof NcAlarmSettingsPatchSchema>

/**
 * What one arm mode actually arms, DERIVED from the enabled rules gated on it.
 * Never authored, never stored — see `alarm-mode-coverage.ts` for why a stored
 * copy would lie the first time a rule is disabled.
 */
/**
 * Why a device a mode NAMES is nonetheless not armed by it.
 *
 * Each value is an existing authority, never a new flag (D62): `muted` is the
 * per-camera notification switch the Notification Center already owns,
 * `detection-off` is the device's own detection binding being inactive, and
 * `offline` is the device manager's liveness. A fourth reason would mean a
 * fourth authority, and inventing one here is how a panel starts disagreeing
 * with the switches the operator actually used.
 */
export const NcAlarmSkipReasonSchema = z.enum(['muted', 'detection-off', 'offline'])
export type NcAlarmSkipReason = z.infer<typeof NcAlarmSkipReasonSchema>

export const NcAlarmSkippedDeviceSchema = z.object({
  deviceId: z.number().int(),
  reason: NcAlarmSkipReasonSchema,
})
export type NcAlarmSkippedDevice = z.infer<typeof NcAlarmSkippedDeviceSchema>

export const NcAlarmModeCoverageSchema = z.object({
  mode: AlarmArmModeSchema,
  /** Enabled rules gated on `armed_<mode>`. Zero means the mode does nothing. */
  ruleCount: z.number().int().min(0),
  /** At least one covering rule has no device scope, so the mode covers all. */
  allDevices: z.boolean(),
  /** Ids named by the covering rules. A SUBSET when `allDevices` is true. */
  deviceIds: z.array(z.number().int()),
  /**
   * D641: the ids NOT covered although `allDevices` is true — every unscoped
   * covering rule EXCLUDES them (`conditions.devicesExclude`) and no named rule
   * covers them. Always `[]` when `allDevices` is false. Excluded by the rules,
   * which is not the same as skipped by a switch: never in `skippedDevices`.
   * Defaulted so an answer computed before this field parses as "none".
   */
  allDevicesExcept: z.array(z.number().int()).default([]),
  /**
   * Devices this mode NAMES but cannot actually arm, each with the switch that
   * excludes it.
   *
   * "Away armed — 12 cameras" is a promise, and a muted camera among those
   * twelve makes it false in exactly the way nobody notices until an incident.
   * Defaulted to `[]` so a coverage answer computed before this field existed
   * still parses as "nothing known to be skipped" rather than failing the whole
   * alarm tab.
   */
  skippedDevices: z.array(NcAlarmSkippedDeviceSchema).default([]),
})
export type NcAlarmModeCoverage = z.infer<typeof NcAlarmModeCoverageSchema>

/** One covered device that reads open, and whether that refuses the arm. */
export const NcAlarmOpeningSchema = z.object({
  deviceId: z.number().int(),
  name: z.string(),
  /** The device's state word as read (`open`, `unlocked`, …). */
  state: z.string(),
  /** False when the mode's non-blocking list names this device. */
  blocking: z.boolean(),
})
export type NcAlarmOpening = z.infer<typeof NcAlarmOpeningSchema>

/** A device the panel is currently ignoring, and which side of it it is on. */
export const NcAlarmExclusionViewSchema = z.object({
  deviceId: z.number().int(),
  name: z.string(),
  phase: z.enum(['open', 'closed']),
})
export type NcAlarmExclusionView = z.infer<typeof NcAlarmExclusionViewSchema>

/** One mode's openings: devices read open, plus those whose state is unknown. */
export const NcAlarmModeOpeningsSchema = z.object({
  mode: AlarmArmModeSchema,
  devices: z.array(NcAlarmOpeningSchema),
  /** Covered devices whose state could not be read (D49): neither open nor closed. */
  unknown: z.array(z.number().int()),
})
export type NcAlarmModeOpenings = z.infer<typeof NcAlarmModeOpeningsSchema>

/**
 * One alarm INPUT — a (rule, device) pair — the operator bypassed until the
 * next disarm ("Bypass this input until disarm" on a trigger notification, or
 * `nc.bypassAlarmInput`). Reported so an armed alarm with a silenced input
 * never looks fully armed (D62: off must never look like broken).
 */
export const NcAlarmInputBypassViewSchema = z.object({
  ruleId: z.string(),
  /** The rule's current name (its frozen name when the rule is gone). */
  ruleName: z.string(),
  /** The input: the sensor of the match, else its camera. */
  deviceId: z.number().int(),
  /** The input's current name. */
  name: z.string(),
  /** When it was bypassed (ms epoch). */
  since: z.number(),
  /** Triggers from this input dropped since. */
  dropped: z.number().int().min(0),
})
export type NcAlarmInputBypassView = z.infer<typeof NcAlarmInputBypassViewSchema>

/** Why a lock the alarm told to lock did not end up locked (D1296). */
export const NcAlarmLockFailReasonSchema = z.enum([
  // The bolt met something and stopped.
  'jammed',
  // It answered, and it is not locked.
  'not-locked',
  // Nothing came back in time, or its state cannot be read.
  'no-answer',
  // The command itself was refused or failed.
  'command-failed',
])
export type NcAlarmLockFailReason = z.infer<typeof NcAlarmLockFailReasonSchema>

/** One lock a mode covers, and how the alarm's last command to it ended. */
export const NcAlarmLockViewSchema = z.object({
  deviceId: z.number().int(),
  /**
   * The last time it did not lock; null = none since it was last seen locked. It stands until the
   * lock reads locked again, a restart included; what the lock reads NOW is its state.
   */
  lastFailure: z
    .object({
      reason: NcAlarmLockFailReasonSchema,
      /** When the outcome was judged (ms epoch). */
      at: z.number(),
    })
    .nullable(),
})
export type NcAlarmLockView = z.infer<typeof NcAlarmLockViewSchema>

export const NcAlarmLiveSchema = z.object({
  state: AlarmStateSchema,
  /** The mode being armed into (exit delay) or held; null when disarmed. */
  targetMode: AlarmArmModeSchema.nullable(),
  availableModes: z.array(AlarmArmModeSchema),
  openings: z.array(NcAlarmModeOpeningsSchema),
  exclusions: z.array(NcAlarmExclusionViewSchema),
  /**
   * Inputs bypassed for the rest of this arm session; cleared on disarm.
   * Defaulted so an older hub answer still parses (as "none known").
   */
  bypassedInputs: z.array(NcAlarmInputBypassViewSchema).default([]),
  /**
   * The covered locks (D1296). Absent = not known (an older hub, or the panel has not started
   * keeping them), and a lock missing from the list is not known either: never "no failure".
   */
  locks: z.array(NcAlarmLockViewSchema).optional(),
})
export type NcAlarmLive = z.infer<typeof NcAlarmLiveSchema>

export const NcAlarmConfigSchema = z.object({
  /**
   * The panel's device id, or null when this install has no panel (the ensure
   * step failed, or this is not the hub). Null is the honest answer: an editor
   * that rendered delays for a panel that does not exist would be a form whose
   * Save does nothing.
   */
  deviceId: z.number().int().nullable(),
  settings: NcAlarmSettingsSchema,
  /**
   * Named configuration profiles. Optional so an older hub answer still parses;
   * a client without this field shows no picker (single implicit Default).
   */
  profiles: NcAlarmProfilesViewSchema.optional(),
  coverage: z.array(NcAlarmModeCoverageSchema),
  /**
   * The panel as it is NOW — state, what each mode would find open, what is
   * excluded. Optional: a panel-less hub answers without it, and a client
   * must not read its absence as "nothing is open".
   */
  live: NcAlarmLiveSchema.optional(),
})
export type NcAlarmConfig = z.infer<typeof NcAlarmConfigSchema>

/** At most this many ids in one `getAlarmSensors` call — a validation bound, not a target. */
export const NC_ALARM_SENSORS_MAX = 500

export const NcAlarmSensorReadingSchema = z.enum(['open', 'closed', 'unknown', 'not-opening'])
export type NcAlarmSensorReading = z.infer<typeof NcAlarmSensorReadingSchema>

/** One device's state as the alarm reads it — the classifier the arm check uses. */
export const NcAlarmSensorStateSchema = z.object({
  deviceId: z.number().int().positive(),
  reading: NcAlarmSensorReadingSchema,
  /** The word as read (`open`, `closed`, `unlocked`, `stopped`, …); null when unknown / not an opening. */
  state: z.string().nullable(),
  /** Why `unknown`: the read failed, or the slice holds no word its cap defines (a placeholder included). */
  unknownWhy: z.enum(['read-failed', 'unknown-word']).nullable(),
  /** The device manager's liveness as the centre mirrors it; null = not known. */
  online: z.boolean().nullable(),
  /**
   * True when the opening is a cover / lock / switch — the table shows the
   * Secure-on-arm switch and uses the controllable defaults. False for contacts
   * and for non-openings. Defaulted so an older hub answer still parses.
   */
  controllable: z.boolean().default(false),
})
export type NcAlarmSensorState = z.infer<typeof NcAlarmSensorStateSchema>

export const NcAlarmSensorsInputSchema = z.object({
  deviceIds: z.array(z.number().int().positive()).max(NC_ALARM_SENSORS_MAX),
})
export type NcAlarmSensorsInput = z.infer<typeof NcAlarmSensorsInputSchema>

export const NcAlarmSensorsSchema = z.object({
  sensors: z.array(NcAlarmSensorStateSchema),
  readAt: z.number().int().nonnegative(),
})
export type NcAlarmSensors = z.infer<typeof NcAlarmSensorsSchema>

// ── Clip retention asks (proactive per-camera ring sizing) ──────────────

/**
 * The most seconds of footage any notification rule may ask a camera to retain.
 *
 * Sixty, and it is the OCCUPANCY number. An occupancy edge is confirmed by an
 * independent read that lands long after the fact (D279) plus the condition's
 * own `sustainSeconds` (29 s on this hub), so its clip is anchored well in the
 * past — and the other source, the recordings, cannot cover a recent moment:
 * measured against `recording.getAvailability` for a 10 s window at several
 * anchors, full coverage arrived at −18 s on device 104 and −26 s on 101 and
 * 102. That edge is a PHASE of the 10-second segment cycle, not a number. The
 * ring therefore has to hold the moment until the recordings can take it over:
 * the worst measured phase (26 s) plus the confirmation lag (29 s) is 55 s, and
 * 60 is the round number above it.
 *
 * It is a ceiling, not a default. Every other rule kind asks for its own window
 * plus the dispatch margin, which is roughly a third of this.
 */
export const NC_CLIP_RETENTION_MAX_SEC = 60

/**
 * ONE rule's demand on ONE camera's clip ring.
 *
 * A rule, not a camera: the broker takes the MAX over the asks that reach a
 * camera, so the answer stays a faithful description of the rules and the
 * bounding (the byte budget, the broker's own ceiling) stays where the cost
 * lives. A camera that appears in no ask is being told **nothing** — which is
 * a different thing from never having been told, and only the envelope
 * (`rulesLoaded`) can tell those apart.
 */
export const NcClipRetentionAskSchema = z.object({
  /**
   * The camera this ask is about. **Absent = every camera**, which is what a
   * rule with no `conditions.devices` means: it can fire anywhere, so it is
   * asking everywhere.
   */
  deviceId: z.number().int().nonnegative().optional(),
  /** Seconds of history the rule needs held for it. Never zero — a rule that
   *  needs nothing produces no ask at all. */
  seconds: z.number().min(0).max(NC_CLIP_RETENTION_MAX_SEC),
  /** The profile the rule cuts from, when it named one. Absent = the cheapest
   *  assigned, which is what the cut defaults to. */
  profile: CamProfileSchema.optional(),
  /** Who is asking — so a retention the operator did not expect names a rule. */
  ruleId: z.string(),
  ruleName: z.string(),
  /** Why this many seconds: the rule's own window, or the occupancy ceiling. */
  reason: z.enum(['window', 'occupancy']),
})
export type NcClipRetentionAsk = z.infer<typeof NcClipRetentionAskSchema>

/**
 * The whole answer, with the one bit that keeps absence from reading as zero.
 *
 * `rulesLoaded` is false until the rule ledger has completed a load at least
 * once. A centre that is up but has not read its rules yet answers with an
 * empty ask list that means nothing at all — applying it would drop every
 * camera's ring to zero for the first events after a restart, which is the
 * footage this mechanism exists to keep.
 */
export const NcClipRetentionPlanSchema = z.object({
  rulesLoaded: z.boolean(),
  asks: z.array(NcClipRetentionAskSchema).readonly(),
})
export type NcClipRetentionPlan = z.infer<typeof NcClipRetentionPlanSchema>

// ── Capability definition ───────────────────────────────────────────

export const notificationRulesCapability = {
  name: 'notification-rules',
  scope: 'system',
  mode: 'singleton',
  methods: {
    /** List the notification rules. */
    listRules: method(z.object({}), z.object({ rules: z.array(NcRuleSchema) }), {
      auth: 'admin',
    }),
    /**
     * The notification rules that wait on a value of `service`.
     * For the `services` door alone (the `callerAddonId` stamp), which answers `services.usage`:
     * the ids may be of one person's items. A rule row that does not parse makes the kind unread.
     */
    listServiceMentions: method(z.object({ service: z.string().min(1) }), ServiceMentionsSchema, {
      auth: 'admin',
    }),
    /** Fetch one notification rule by id; null when absent. */
    getRule: method(z.object({ ruleId: z.string() }), z.object({ rule: NcRuleSchema.nullable() }), {
      auth: 'admin',
    }),
    // First `caller: 'required'` adopters (D-1 / NC P0): the hub router
    // injects `{ userId, isAdmin }` from the authenticated session; the
    // provider stamps `createdBy` from it — never from client input.
    /** Create a notification rule. */
    createRule: method(z.object({ rule: NcRuleInputSchema }), z.object({ rule: NcRuleSchema }), {
      kind: 'mutation',
      auth: 'admin',
      caller: 'required',
    }),
    /** Update a notification rule; the full rule must be sent. */
    updateRule: method(NcRuleUpdateInputSchema, z.object({ rule: NcRuleSchema }), {
      kind: 'mutation',
      auth: 'admin',
      caller: 'required',
    }),
    /** Delete a notification rule. */
    deleteRule: method(z.object({ ruleId: z.string() }), z.object({ success: z.literal(true) }), {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Enable or disable a notification rule. */
    setRuleEnabled: method(
      z.object({ ruleId: z.string(), enabled: z.boolean() }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * Every rule of every kind with its tags — event rules, summaries, timelapses, device reports
     * and the calendar digests that have not moved to the calendars yet. The `tags` cap counts and
     * rewrites from this one read; a rule without tags is listed with `[]`.
     *
     * See D1054.
     */
    listRuleTags: method(z.object({}), z.object({ rules: z.array(NcRuleTagsEntrySchema) }), {
      kind: 'query',
      auth: 'admin',
    }),
    /**
     * Replace ONE rule's tags and nothing else — the `tags` cap's rename and remove write through
     * this. `kind` names the store the rule lives in. Normalised on write (trimmed, deduplicated
     * case-insensitively); `[]` clears them.
     *
     * See D1054.
     */
    setRuleTags: method(
      z.object({
        kind: NcTaggedRuleKindSchema,
        ruleId: z.string(),
        tags: TagsFieldSchema,
        tagIds: TagIdsFieldSchema.optional(),
      }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * WHAT THE RULES ACTUALLY ASK the stream broker to retain, per camera.
     *
     * The notification centre owns the rules, so it is the only thing that can
     * say how much history a camera's notifications will ever reach back for.
     * Before this the broker guessed — a flat minute on every camera — and
     * learned the PROFILE reactively, after the first clip had already been cut
     * from the wrong one. This is the same ask stated once, in front.
     *
     * A QUERY, pulled by each node's broker, not a push: brokers are per node
     * (a camera's ring lives wherever its stream is ingested) while this cap is
     * a singleton, so a push would have to enumerate the cluster. The pull also
     * makes the failure mode right — a broker that cannot reach the centre
     * keeps the plan it has, and a plan that has never arrived is UNKNOWN
     * rather than empty (D49: a read that fails changes nothing).
     */
    getClipRetentionAsks: method(z.object({}), NcClipRetentionPlanSchema, {
      auth: 'admin',
    }),

    /**
     * PERMANENT per-camera mute — the notifications half of the per-camera function switch group.
     *
     * See D61.
     *
     * Deliberately NOT a snooze. A snooze is bounded at
     * {@link NC_SNOOZE_MAX_MINUTES} on purpose — "a snooze that could not
     * expire would be an outage the operator asked for once and forgot" — and
     * widening it to express "this camera never notifies" would destroy that
     * property for every snooze. A mute is the other thing: an explicit,
     * indefinite, admin-only decision, visible in the switch group next to the
     * other four, and reported on `CameraStatus.switchedOff` so a silent
     * camera never reads as a working one.
     *
     * Returned as ONE list rather than a per-camera query: the group's reader
     * needs every camera's state, and a per-camera fan-out over the viewer's
     * single WebSocket is N frames serialised on one socket.
     */
    listDeviceMutes: method(
      z.object({}),
      z.object({ mutedDeviceIds: z.array(z.number().int()).readonly() }),
      { auth: 'admin' },
    ),
    /**
     * Mute or unmute one camera. Idempotent; an unmute of a camera that was
     * never muted succeeds.
     */
    setDeviceMuted: method(
      z.object({ deviceId: z.number().int(), muted: z.boolean() }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * What is silent for the CALLER: the cameras whose notifications they stopped
     * for themselves, and the ones an administrator muted for the whole house, so an app can tell
     * the two apart. Only devices the caller may see, in both lists. Throws when the stops were
     * never read: an empty list means "none", never "not known".
     */
    listMyDeviceStops: method(
      z.object({}),
      z.object({
        stoppedDeviceIds: z.array(z.number().int()).readonly(),
        mutedForAllDeviceIds: z.array(z.number().int()).readonly(),
      }),
      { auth: 'protected', role: 'baseline', caller: 'required', callerReach: 'events' },
    ),
    /**
     * Stop, or start again, the notifications of one camera on the CALLER's own phones.
     * Not a snooze: it has no end and owes no digest. It never reaches a shared
     * destination, another person's phone, an alarm rule or a danger (smoke, water, gas), and it is
     * not the house-wide `setDeviceMuted`. In a notifier group only the caller's own phones are left
     * out. Idempotent. Refused for a device the caller may not see or that does not exist, and for
     * a credential that is not a signed-in person.
     */
    setMyDeviceStop: method(
      z.object({ deviceId: z.number().int(), stopped: z.boolean() }),
      z.object({ success: z.literal(true) }),
      {
        kind: 'mutation',
        auth: 'protected',
        role: 'baseline',
        caller: 'required',
        callerReach: 'events',
      },
    ),
    /**
     * Dry-run a rule against recently persisted records (object events for
     * `immediate`, closed tracks for `track-end`). Mutation kind only to
     * carry the full rule object safely; no side effects.
     */
    testRule: method(
      z.object({
        rule: NcRuleInputSchema,
        lookbackMinutes: z.number().int().min(1).max(1440).default(60),
      }),
      z.object({ results: z.array(NcTestResultSchema) }),
      { kind: 'mutation', auth: 'admin' },
    ),
    /**
     * The STATE SUMMARY a system rule would send now — for a saved rule or an unsaved draft. Pure:
     * sends nothing, stamps nothing. A MUTATION only for transport (a whole rule does not belong in
     * a GET URL). Admin, like `testRule`: it names devices and nodes across the installation.
     *
     * See D647.
     */
    previewStateSummary: method(
      z.object({ rule: NcRuleInputSchema }),
      NcStateSummaryPreviewSchema,
      { kind: 'mutation', auth: 'admin', access: 'view' },
    ),
    /**
     * What is open now — low batteries and consumables, nodes down, updates waiting — as the
     * ledgers of the system notifications hold it. From memory: no device is asked.
     */
    getStandingState: method(z.object({}), NcStandingStateSchema, {
      kind: 'query',
      auth: 'admin',
    }),
    /**
     * The machine-readable condition surface a rule editor renders from, plus
     * the picker VOCABULARY those conditions draw on.
     *
     * `taxonomy` is optional so an older provider that only returns `catalog`
     * still validates; a client that receives none keeps free-text inputs.
     * It was previously served ONLY on the `nc.getConditionCatalog` bridge
     * action, which is why the viewer had grouped pickers and the admin UI —
     * which reaches this cap — was stuck typing `person` from memory.
     */
    getConditionCatalog: method(
      z.object({}),
      z.object({
        catalog: z.array(NcConditionDescriptorSchema),
        taxonomy: NcTaxonomySchema.optional(),
      }),
    ),
    /** The declared `{{var}}` vocabulary; editors filter it with `templateVarsFor`. */
    getTemplateCatalog: method(
      z.object({}),
      z.object({
        vars: z.array(NcTemplateVarDescriptorSchema),
        /** Per-situation default texts; absent on a hub that predates them. */
        defaults: z.array(NcTemplateDefaultSchema),
      }),
    ),
    /**
     * Render a template with example values, through the hub's text catalog.
     * Pure: sends nothing. A MUTATION only for transport — a 2.5k-char draft in
     * a batched GET URL risks length limits — so access stays `view`, the same
     * as `getTemplateCatalog`.
     */
    previewTemplate: method(NcTemplatePreviewInputSchema, NcTemplatePreviewSchema, {
      kind: 'mutation',
      access: 'view',
    }),
    /**
     * The history of notifications sent: the rule that fired, a summary of the subject, target,
     * status, times and the error of a failed one. Newest first, at most `filter.limit`. An entry
     * is kept as long as its delivery record, there is no separate retention. Administrators only.
     * What a personal rule with a service condition sent is told to its owner alone.
     *
     * A read-only view over the durable outbox; retention is the outbox's own terminal-row prune horizon.
     */
    getHistory: method(
      z.object({
        filter: NcHistoryFilterSchema.default({
          limit: NC_HISTORY_LIMIT_DEFAULT,
        }),
      }),
      z.object({
        entries: z.array(NcHistoryEntrySchema),
        /**
         * Present only on a `trackIds` read: how far back the answer can be trusted. `historyFrom`
         * is the fire time before which a row may exist that this answer does not carry (the
         * outbox's retention cutoff, or the oldest row read when the scan hit its ceiling);
         * `null` when nothing is ever pruned. `truncated`: the scan stopped at its ceiling.
         */
        trackHistory: z
          .object({ historyFrom: z.number().nullable(), truncated: z.boolean() })
          .optional(),
      }),
      { auth: 'admin', caller: 'required', systemCaller: true },
    ),
    /**
     * The newest delivery of every rule, in ONE bounded read of the outbox —
     * the "Last run" column. Never a `getHistory` per rule. A rule with no
     * delivery inside `horizonMs` is absent from `runs`; see
     * {@link NcRuleLastRunsSchema} for what absent means. A store that cannot
     * answer FAILS the call rather than answering "nothing ran". Admin-only,
     * like `getHistory`, of which it is a projection.
     */
    getRuleLastRuns: method(z.object({}), NcRuleLastRunsSchema, {
      auth: 'admin',
      caller: 'required',
      systemCaller: true,
    }),
    /**
     * Mint a fresh, externally-reachable URL for one artefact a history row
     * named in {@link NcHistoryEntrySchema.shape.artifactIds} — the SAME
     * signed-link mechanism the dispatcher uses to attach media to an
     * outgoing notification (one derivation; this never re-implements it).
     *
     * `url: null` on THREE causes a caller must treat identically ("no image
     * right now", never a broken link): the id is unknown, its artefact has
     * expired past the retained shelf's own age bound, or this install has no
     * externally-reachable base URL. A caller that received a URL on a
     * previous call and now gets `null` must stop showing it — a link that
     * worked five minutes ago is not proof it works now.
     */
    resolveArtifactUrl: method(
      z.object({ artifactId: z.string().min(1) }),
      z.object({ url: z.string().nullable() }),
      { auth: 'admin' },
    ),

    /**
     * Mint the tap-through buttons a notification sent OUTSIDE a rule carries (an automation's or
     * an Action's notify step): one vocabulary action on one device per button, on the same token
     * plane a rule's buttons use — a single-use `device-command` grant per button, redeemed by the
     * centre's own callback route. The caller attaches `actions` to the notification it sends
     * through `notification-output`.
     *
     * See D47.
     *
     * A button that cannot be minted is returned in `dropped` with its reason;
     * it never fails the call, because a button must not cost the notification.
     */
    mintDeviceCommandButtons: method(
      NcMintDeviceCommandButtonsInputSchema,
      NcMintDeviceCommandButtonsResultSchema,
      { kind: 'mutation', auth: 'admin' },
    ),

    /**
     * Media of ONE camera, taken now, as the paths a rule delivery carries: what a test
     * notification attaches (the phone test push asks through this). One entry per requested
     * kind, each either a path or a typed refusal; a kind that cannot be made never fails the
     * call and is never dropped silently. No bytes and no signed link are returned: the call
     * registers one `test-<now>` delivery for the user it is for (`liveUserId`, else the
     * audience), and the phone opens each kind by its artifact id with its device credential.
     *
     * `image` is a fresh snapshot. `gif` and `video` are one cut of the camera's clip ring
     * (4 s before now, 2 s after), so the call waits for the post-roll and the render:
     * expect 5 to 15 s when either is asked, about 1 s for an image alone. `live` is the
     * reference `live/<dlv>` of that test delivery. Every kind is refused `no-access` without a user to
     * own it and `not-supported` without a delivery index; the media kinds also
     * `no-public-url` without a public endpoint to publish through.
     */
    produceTestMedia: method(NcProduceTestMediaInputSchema, NcProduceTestMediaResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),

    /**
     * Run ONE action of a push notification the hub already sent, for the person it was sent to.
     * The phone posts `{n, k, t, v}` to the hub, which checks the key `k` and calls this with the
     * person that key names. `SNOOZE` opens the same per-rule window the snooze button of that
     * notification opens; `DELETE` removes the notification from the history and from the delivery
     * queue. A type that is not supported yet (`POSTPONE`, `MARK_AS_READ`) is refused
     * `not-allowed`, and so is a notification that is not addressed to `userId`.
     *
     * See planning#1263.
     */
    applyPushAction: method(NcPushActionInputSchema, NcPushActionResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),

    /**
     * Snooze windows currently in effect, plus any whose digest has not yet
     * gone out. `caller: 'required'`: a user sees their OWN windows and the
     * global ones that silence them, never another person's private silence.
     * An admin sees every window — a household-wide silence is exactly the
     * thing an operator has to be able to find and cancel.
     */
    listSnoozes: method(z.object({}), z.object({ snoozes: z.array(NcSnoozeSchema) }), {
      caller: 'required',
    }),
    /**
     * Open a window. `userId` is stamped from the caller; a GLOBAL window is
     * permission-checked server-side (the rule's `snoozeAllowGlobal` for a
     * rule-scoped one, admin for a camera or the whole feed) — a client asking
     * for one it may not have is rejected, never silently downgraded, because
     * a snooze the operator believes is in effect and is not is the same
     * failure as one they cannot end.
     */
    createSnooze: method(
      z.object({ snooze: NcSnoozeInputSchema }),
      z.object({ snooze: NcSnoozeSchema }),
      { kind: 'mutation', caller: 'required' },
    ),
    /**
     * Silence the device of ONE row of a list for the CALLER, for a day or a week
     * ({@link NC_ROW_SILENCE_MINUTES}). `n` is the delivery the row belongs to: it must have been
     * sent to the caller and name the device. The window is the caller's own, whoever the list
     * was also sent to; it is ended with `cancelSnooze`. Refused with a typed reason.
     */
    silenceRowDevice: method(NcRowSilenceInputSchema, NcRowSilenceResultSchema, {
      kind: 'mutation',
      auth: 'protected',
      role: 'baseline',
      caller: 'required',
      callerReach: 'events',
    }),
    /**
     * What taking the device of a row out of the rule that sent it would do: which list changes,
     * the event kinds that will no longer arrive, and the other rules that still speak of the
     * device. Changes nothing. `last-device` when it is the only device the rule listens to.
     */
    previewRowDeviceRemoval: method(NcRowDeviceInputSchema, NcRowDeviceRemovalPreviewSchema, {
      auth: 'admin',
      caller: 'required',
    }),
    /**
     * Take the device of a row out of the rule that sent it, for everybody: removed from the
     * devices the rule listens to, or added to the ones it ignores. The last device a rule
     * listens to is never removed (`last-device`). Answers what `undoRuleDeviceChange` needs.
     */
    removeRowDeviceFromRule: method(NcRowDeviceInputSchema, NcRowDeviceRemovalResultSchema, {
      kind: 'mutation',
      auth: 'admin',
      caller: 'required',
    }),
    /**
     * Put a rule's device list back exactly as `removeRowDeviceFromRule` found it. Refused
     * `rule-changed` when the rule was edited in between.
     */
    undoRuleDeviceChange: method(NcRuleDeviceChangeUndoSchema, NcRuleDeviceRestoreResultSchema, {
      kind: 'mutation',
      auth: 'admin',
      caller: 'required',
    }),
    /** Make a rule speak of a device it ignores again. `not-excluded` when it does not. */
    restoreRuleDevice: method(
      z.object({ ruleId: z.string(), deviceId: z.number().int().positive() }),
      NcRuleDeviceRestoreResultSchema,
      { kind: 'mutation', auth: 'admin', caller: 'required' },
    ),
    /**
     * The rules that do not speak of every device: the devices each ignores and, when it listens
     * to some only, which. A person's own silences are `listSnoozes` and `listMyDeviceStops`.
     */
    listRuleDeviceScopes: method(
      z.object({}),
      z.object({ rules: z.array(NcRuleDeviceScopeSchema) }),
      {
        auth: 'admin',
      },
    ),
    /**
     * End a window NOW. The digest still goes out (what was hidden while it
     * was open is still what the operator missed); only the silence stops.
     * A user may cancel their own; an admin may cancel any.
     */
    cancelSnooze: method(
      z.object({ snoozeId: z.string() }),
      z.object({ success: z.literal(true) }),
      { kind: 'mutation', caller: 'required' },
    ),

    /**
     * The alarm panel's settings, what each mode ACTUALLY arms, and — when a
     * panel exists — its `live` state: current state and target mode, what
     * each mode would find open (blocking or not, and what is unknown), and
     * the devices currently excluded.
     *
     * Coverage is returned by the same call as the settings on purpose: they
     * are read together or not at all. An editor that showed the delays
     * without the coverage would let an operator tune an exit delay for a mode
     * that arms nothing, which is the failure this whole surface exists to
     * make visible.
     */
    getAlarmConfig: method(z.object({}), NcAlarmConfigSchema, {
      auth: 'admin',
    }),
    /**
     * Patch the settings (durations — global and per mode —, recipients, per-mode non-blocking
     * lists or one membership edit; `announceArm` is accepted and ignored). Returns the WHOLE
     * config, coverage and `live` included, so a client never has to guess what the server settled
     * on — the panel clamps and normalises, and a form that re-rendered from its own input would
     * show a value the alarm is not using.
     *
     * See D630.
     */
    setAlarmConfig: method(z.object({ patch: NcAlarmSettingsPatchSchema }), NcAlarmConfigSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /**
     * Create a named profile. Without `cloneFromId` the new profile starts at
     * system defaults (empty memberships); with it, a copy of that profile.
     * Does not activate — the operator switches explicitly.
     */
    createAlarmProfile: method(NcAlarmCreateProfileInputSchema, NcAlarmConfigSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Rename a profile (Default included — only the name, never the id). */
    renameAlarmProfile: method(NcAlarmRenameProfileInputSchema, NcAlarmConfigSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /**
     * Delete a non-default profile. If it was active, Default becomes active
     * and its settings are applied for arm decisions.
     */
    deleteAlarmProfile: method(NcAlarmProfileIdInputSchema, NcAlarmConfigSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /**
     * Make this profile active: its membership/delays blob is applied to the
     * panel so the next arm uses it.
     */
    activateAlarmProfile: method(NcAlarmProfileIdInputSchema, NcAlarmConfigSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /**
     * The CURRENT state of each asked device as the alarm reads it: open, closed, unknown (why) or
     * not an opening, plus whether the device is reachable. Judged by the same rules as the check
     * made when arming, so an editor and the arming never disagree. The caller names the ids; at
     * most 500.
     *
     * See D697.
     *
     * Classified by `alarm-openings.ts`, the table the arm check uses; the bound is `NC_ALARM_SENSORS_MAX`.
     */
    getAlarmSensors: method(NcAlarmSensorsInputSchema, NcAlarmSensorsSchema, {
      auth: 'admin',
    }),
  },
  vocabulary: {
    notOperatorFacing: 'notification rules — authored on their own page',
  },
} as const satisfies CapabilityDefinition

export type INotificationRulesProvider = InferProvider<typeof notificationRulesCapability>
