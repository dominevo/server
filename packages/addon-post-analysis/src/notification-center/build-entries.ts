/**
 * Extracted from NotificationCenter (buildEntries, resolveUserTargets, reportMutedDrop, reportNoMatch, reportRuleNonMatch).
 * The class method forwards private state through {@link BuildEntriesHost}.
 */

import { applianceCycleOf, sensorOf } from './appliance-cycle.js'
import { sensorEdgeTold } from './lock-door-edge.js'
import { frozenLockOpener } from './lock-opener.js'
import { frozenLockPrincipal } from './lock-principal-vars.js'
import { frozenSensorState } from './sensor-state-label.js'
import { alarmIncidentGroup } from './alarm/alarm-incident-group.js'
import { ruleCropZoneIds } from './close-grouped-pass.js'
import { frozenConfirmPolicy } from './confirm-policy.js'
import { type NcDeviceAccess, pickUserTargets } from './device-access.js'
import { NcDeviceMuteStore } from './device-mute-store.js'
import type { NcBuildEntriesExtras } from './evaluate-and-enqueue.js'
import type { NcEventOrigin, NcRuleOutcome } from './event-intake.js'
import { frozenLinkedMode, linkedMediaOf, linkedMediaOwners } from './linked-camera-media.js'
import { noMatchReportKey } from './no-match-report-key.js'
import { rowDrawing } from './drawn-content.js'
import type { NcOutboxEnqueueInput, NcOutboxOccupancySubject, NcOutboxPayload } from './outbox.js'
import { SILENT_PRIORITY, silentParams } from './quiet-night.js'
import { coverHoldMs, coverWinnersFor } from './replace-cover.js'
import type { ActionStepsOf } from './snooze-exempt.js'
import { frozenRuleAiPolicy } from './rule-ai-policy.js'
import { NcRuleAiStore } from './rule-ai-store.js'
import type {
  NcEvaluation,
  NcOccupancySubject,
  NcRuleSubject,
  NcSubjectKind,
  NcSystemEventExcludingFilter,
} from './rule-engine.js'
import {
  effectiveMediaPolicyForRule,
  isLinkedSetSubject,
  NC_UNCLASSED_SUBJECT,
  notifiesOnlyAsStandIn,
  ruleHearsDoorAsAlarm,
} from './rule-engine.js'
import { targetDelivery, targetsInSchedule } from './target-settings.js'
import { NcRuleStore } from './rule-store.js'
import { gateOwnerOf, isPersonallyGated } from './service-value-privacy.js'
import type { IScopedLogger, NcConditions, NcRule, NcRuleTarget, TimeSite } from '@dominevo/types'
import {
  keepInFrontField,
  keepInFrontMinOfRule,
  NC_MEDIA_IMAGE_DEFAULT,
  scheduleNamesUnreadModes,
} from '@dominevo/types'
import type { NotificationCenterDeps } from './index.js'

/** The user slice the rule→user fan-out needs (what a user may SEE is asked of the hub per device). */
export interface NcUserGrant {
  readonly id: string
  readonly isAdmin: boolean
}
/** The media half of an outbox payload — what a rule's media policy freezes. */
export type NcMediaPolicyFields = Pick<
  NcOutboxPayload,
  | 'media'
  | 'mediaImage'
  | 'triggerZoneIds'
  | 'mediaProfile'
  | 'mediaGif'
  | 'mediaClip'
  | 'mediaAudio'
  | 'mediaLinkedCameras'
  | 'mediaLive'
  | 'mediaLiveTransport'
  | 'mediaLiveProfile'
  | 'mediaDevices'
  | 'mediaClipPreRollSec'
  | 'mediaClipSpeed'
  | 'mediaClipPostRollSec'
>
/**
 * A rule's media policy, as the fields a row freezes — ONE derivation, used by
 * every row a rule addresses AND by the alarm's own announcement row when it is
 * the COMBINED siren (the triggering rule's pictures on the alarm's words).
 *
 * `effectiveMediaPolicyForRule` resolves the picture MODE (D897) — a sensor
 * rule's included: it goes through the same selector and render stage as a
 * detection rule. `triggerZoneIds` are the zones of the rule that owns the
 * media (the SOURCE rule of a combined alarm row). Nothing is drawn on a rule's
 * picture (D1249), so no drawing option is frozen here.
 */
export function mediaPolicyFields(
  mediaRule: NcRule,
  cropZoneIds: readonly string[] | undefined,
): NcMediaPolicyFields {
  const media = effectiveMediaPolicyForRule(mediaRule)
  const image = media.image ?? NC_MEDIA_IMAGE_DEFAULT
  return {
    // `media` keeps its one remaining meaning on the row: does it ship a still.
    media: image === 'none' ? 'none' : 'best',
    mediaImage: image,
    // The zones the CONDITION matched on: the still ladder needs them to avoid attaching a frame from
    // after the subject left (the zone condition, or occupancy's own scoped zone).
    ...(cropZoneIds !== undefined ? { triggerZoneIds: [...cropZoneIds] } : {}),
    ...(media.profile !== undefined ? { mediaProfile: media.profile } : {}),
    ...(media.gif === true ? { mediaGif: true } : {}),
    ...(media.clip === true ? { mediaClip: true } : {}),
    ...(media.audio === true ? { mediaAudio: true } : {}),
    ...(media.linkedCameras !== undefined ? { mediaLinkedCameras: media.linkedCameras } : {}),
    ...(media.live === true ? { mediaLive: true } : {}),
    // Absent = webrtc / the default profile: only an explicit choice is frozen on the row.
    ...(media.liveTransport !== undefined ? { mediaLiveTransport: media.liveTransport } : {}),
    ...(media.liveProfile !== undefined ? { mediaLiveProfile: media.liveProfile } : {}),
    // Absent = on: an old rule (and an old outbox row) shows the linked devices too.
    ...(media.devices === false ? { mediaDevices: false } : {}),
    ...(media.clipPreRollSec !== undefined ? { mediaClipPreRollSec: media.clipPreRollSec } : {}),
    ...(media.clipSpeed !== undefined ? { mediaClipSpeed: media.clipSpeed } : {}),
    ...(media.clipPostRollSec !== undefined ? { mediaClipPostRollSec: media.clipPostRollSec } : {}),
  }
}
export const NO_MATCH_REPORT_INTERVAL_MS = 60_000
/**
 * Freeze the matched occupancy edge onto the outbox payload subject (A5) — the
 * source of the dispatcher's `{{zone}}`/`{{count}}`/`{{capacity}}` vars.
 *
 * `capacity` is the RULE's configured `occupancy.count`, NOT the edge's key
 * threshold: a `<=C` rule keys on threshold `C+1`, so the threshold would
 * misreport the operator's capacity by one. The rule condition is present by
 * construction (the engine's occupancy branch fires only when it is); the
 * threshold fallback keeps the freeze total without a cast, and is exact for
 * every op but `<=`.
 */
export function frozenOccupancy(
  rule: NcRule,
  occ: NcOccupancySubject,
  debugTools: boolean,
): NcOutboxOccupancySubject {
  return {
    ...(occ.zoneName !== undefined ? { zone: occ.zoneName } : {}),
    count: occ.count,
    capacity: rule.conditions.occupancy?.count ?? occ.threshold,
    occupied: occ.occupied,
    ...(occ.className !== undefined ? { className: occ.className } : {}),
    ...(occ.previousCount !== undefined ? { previousCount: occ.previousCount } : {}),
    ...(occ.previousSinceMs !== undefined ? { previousSinceMs: occ.previousSinceMs } : {}),
    ...(occ.recentChanges !== undefined ? { recentChanges: occ.recentChanges } : {}),
    ...(debugTools && occ.witness !== undefined
      ? {
          debug: {
            ...occ.witness,
            ...(occ.zoneId !== undefined ? { zoneId: occ.zoneId } : {}),
            ...(rule.conditions.occupancy !== undefined
              ? { op: rule.conditions.occupancy.op }
              : {}),
          },
        }
      : {}),
  }
}
/** What a delivered parcel was judged with, for its review box (planning#1650). A pick-up has none. */
function frozenPackageDebug(
  subject: NcRuleSubject,
): Pick<NcOutboxPayload['subject'], 'packageDebug'> {
  const { packagePhase, packageSeen, packageLlmVerdict } = subject
  if (packagePhase !== 'delivered') return {}
  return {
    packageDebug: {
      ...(packageSeen === undefined ? {} : { seen: packageSeen }),
      ...(packageLlmVerdict === undefined ? {} : { check: packageLlmVerdict }),
    },
  }
}
export function notificationZones(rule: NcRule, subject: NcRuleSubject): readonly string[] {
  const configured = rule.conditions.zones?.ids
  if (configured === undefined || configured.length === 0) return subject.zones
  const allowed = new Set(configured)
  return subject.zones.filter((zoneId) => allowed.has(zoneId))
}
export interface BuildEntriesHost {
  /** The Actions mirror: an alarm-actuating rule is never held (planning#1481). */
  readonly actionStepsOf?: ActionStepsOf
  readonly deps: NotificationCenterDeps
  readonly deviceMutes: NcDeviceMuteStore
  readonly lastMutedReportAt: Map<string, number>
  readonly lastNoMatchReportAt: Map<string, number>
  readonly logger: IScopedLogger
  readonly mutedSuppressed: Map<string, number>
  readonly noMatchSuppressed: Map<string, number>
  readonly now: () => number
  ownedTargetsAt: number
  ownedTargetsCache: ReadonlyMap<string, readonly string[]> | null
  reportSceneSuppression(
    rule: { readonly id: string; readonly name: string; readonly conditions: NcConditions },
    subject: NcRuleSubject,
  ): void
  reportSystemFilterExclusion(
    rule: { readonly id: string; readonly name: string },
    subject: NcRuleSubject,
    filter: NcSystemEventExcludingFilter,
  ): void
  readonly ruleAi: NcRuleAiStore
  readonly rules: NcRuleStore
  scheduleSite?(): TimeSite | undefined
  /** The display name of a device, when the directory knows it. */
  sensorName(deviceId: number): string | undefined
  userFanoutUnavailableLogged: boolean
  userGrantsAt: number
  userGrantsCache: readonly NcUserGrant[] | null
}

export function buildEntries(
  host: BuildEntriesHost,
  rule: NcRule,
  subject: NcRuleSubject,
  kind: NcSubjectKind,
  matchedOn: readonly string[] | undefined,
  userTargets: readonly NcRuleTarget[] = [],
  origin: NcEventOrigin = 'pipeline',
  cooldown?: { readonly key: string; readonly at: number },
  extras?: NcBuildEntriesExtras,
): readonly NcOutboxEnqueueInput[] {
  // Event-owned media resolves by `eventId` (the object/package event id);
  // device events have none. Track-scoped triggers dedup per track
  // (maxPerTrack:1); discrete device/package events dedup per record, so a
  // delivery + a pick-up on ONE source track are never collapsed into one —
  // and a record keyed on a reusable rowid dedups on its generation
  // (`outbox-key.ts`, D694), never on the id alone.
  const hasEventMedia = kind === 'object-event' || kind === 'package-event'
  const isTrackScoped = kind === 'object-event' || kind === 'track-end'
  const isSystemEvent = kind === 'system-event'
  // ── THE COMBINED ALARM NOTIFICATION ──────────────────────────────────
  //
  // A system event carries no media of its own, and that is right for every
  // one of them but this: an alarm a rule set off owns the very frames that
  // set it off. So the row takes the ALARM's words and the TRIGGERING rule's
  // media policy and subject — one row, one push, with the picture on it.
  //
  // The media policy is the source rule's, never this rule's: the rule that
  // says "notify me when the alarm goes off" is a system-event rule and has
  // no media policy worth the name, while the rule that matched the intruder
  // was authored with one. A source rule that has since been deleted falls
  // back to this rule, i.e. to no media — degraded, never broken.
  const alarmSource = subject.systemEvent?.alarmSource
  const mediaRule = alarmSource !== undefined ? (host.rules.get(alarmSource.ruleId) ?? rule) : rule
  const noMedia = isSystemEvent && alarmSource === undefined
  // Per-target opt-out is applied HERE, at enqueue: an opted-out target gets
  // no outbox row at all — so history carries no false `sent` claim for a
  // notification the user asked never to receive. (The dispatcher keeps a
  // deliver-time opt-out gate as defense-in-depth for rows enqueued before an
  // opt-out toggle.) An ALL-opted-out fire yields zero entries → the caller's
  // `inserted > 0` gate then leaves the cooldown unconsumed.
  // Rule targets + the user fan-out, deduped by target id (a target both
  // addressed directly and owned by an addressed user sends ONCE). The
  // per-user opt-out filter below applies to the merged set, so a user's
  // disabledTargetIds silence their fanned-out targets too.
  const direct = new Set(rule.targets.map((t) => t.targetId))
  const renderedZones = notificationZones(rule, subject)
  const confirm = frozenConfirmPolicy(rule, isSystemEvent)
  // The zones of the rule whose MEDIA this row carries: on a combined alarm
  // row that is the source rule, not the system rule that says "the alarm
  // went off" — which has no zone and used to strip the PLACE filter from
  // the one push the incident gets (D897).
  const cropZoneIds = ruleCropZoneIds(mediaRule)
  const allTargets = [...rule.targets, ...userTargets.filter((t) => !direct.has(t.targetId))]
  const linkedOwners =
    !noMedia && subject.linkedStills !== undefined
      ? linkedMediaOwners(subject.linkedStills, frozenLinkedMode(mediaRule.media))
      : undefined
  // Every camera of the set, whatever the view frozen above: the recipient decides at send (D1321).
  const linkedMedia = noMedia
    ? undefined
    : alarmSource !== undefined
      ? alarmSource.linkedMedia
      : subject.linkedStills !== undefined
        ? linkedMediaOf(subject.linkedStills)
        : undefined
  // An alarm rule's own choice wins over the one of the rule whose media its row carries.
  const alarmMode = alarmSource === undefined ? undefined : rule.media.linkedCameras
  // D692's group, or — on a combined alarm-triggered row whose entry delay saw more than one
  // subject — the incident as one (D705): the same field, the same mosaic path.
  const groupV2 =
    extras?.groupV2 ??
    (subject.systemEvent !== undefined && !noMedia
      ? alarmIncidentGroup(subject.systemEvent, subject.timestamp)
      : undefined)
  // D1032: the per-target settings are the base rule of every delivery path.
  const scheduled = targetsInSchedule(
    host.logger,
    rule,
    allTargets.filter((target) => !rule.disabledTargetIds.includes(target.targetId)),
    subject.timestamp,
    subject.deviceId,
    host.scheduleSite?.(),
  )
  const given = rowDrawing(extras?.content !== undefined ? extras : subject)
  const ours = rowDrawing(extras?.drawing ?? {})
  const keptInFront = keepInFrontField(keepInFrontMinOfRule(rule))
  return scheduled.map((target) => {
    // #487: this target's own texts and priority over the rule's defaults; a
    // fault's warning tier is delivered one level below the rule's priority.
    const configured = targetDelivery(rule, target, subject.systemEvent?.faultSeverity)
    // planning#1580: good news in the night is delivered, without a sound.
    const own =
      subject.systemEvent?.silent === true
        ? {
            ...configured,
            priority: Math.min(configured.priority, SILENT_PRIORITY),
            params: silentParams(configured.params),
          }
        : configured
    // A failure is never worded by a template written for a success (planning#1580).
    const template =
      subject.systemEvent?.failure !== true &&
      !notifiesOnlyAsStandIn(rule.conditions.systemEvent?.kinds, subject.systemEvent) &&
      (own.texts !== undefined || rule.template !== undefined)
        ? { ...rule.template, ...own.texts }
        : undefined
    // The centre's own drawing says what its body says: a body the operator wrote stands alone.
    const drawn = given.content === undefined && template?.body === undefined ? ours : given
    const told = sensorEdgeTold(subject, rule.conditions.sensorTransition !== undefined, () =>
      ruleHearsDoorAsAlarm(rule, host.actionStepsOf),
    )
    const base: NcOutboxPayload = {
      ruleName: rule.name,
      delivery: rule.delivery,
      // The marker, frozen on the durable row: a row an operator injected
      // is identifiable forever after in the outbox and in history. It is
      // stamped only when it is TRUE, so every pre-existing row keeps
      // reading exactly as it did.
      ...(origin === 'synthetic' ? { synthetic: true as const } : {}),
      priority: own.priority,
      ...keptInFront,
      ...(template !== undefined ? { template } : {}),
      ...(own.settings !== undefined ? { targetSettings: own.settings } : {}),
      ...(noMedia ? { media: 'none' as const } : mediaPolicyFields(mediaRule, cropZoneIds)),
      ...(alarmMode !== undefined ? { mediaLinkedCameras: alarmMode } : {}),
      ...(confirm !== undefined
        ? {
            confirm,
            ...(cooldown !== undefined ? { cooldown } : {}),
            ...(extras?.cooldowns !== undefined && extras.cooldowns.length > 0
              ? { cooldowns: extras.cooldowns }
              : {}),
          }
        : {}),
      ...(matchedOn !== undefined && matchedOn.length > 0 ? { matchedOn } : {}),
      // D692: a grouped close's v2 group, written for N >= 1 (C7) — hydration and
      // the record read it; the dispatcher treats a group of one as a plain row.
      ...(groupV2 !== undefined ? { group: groupV2 } : {}),
      ...(extras?.alarmIntrusion !== undefined ? { alarmIntrusion: extras.alarmIntrusion } : {}),
      ...(subject.linkedSensorId !== undefined
        ? {
            linkedSet: {
              sensorId: subject.linkedSensorId,
              rowCameraIds: [...(subject.rowCameraIds ?? [])],
            },
          }
        : {}),
      ...(extras?.alarmMatch === true ? { alarmMatch: true as const } : {}),
      ...drawn,
      ...(own.params !== undefined ? { params: own.params } : {}),
      subject: {
        deviceId: subject.deviceId,
        // The media OWNERS. Ordinarily the subject's own; on a combined
        // alarm row they are the triggering detection's, which is the whole
        // point — the alarm event owns no frame of anything.
        // A SENSOR's linked set names shelf owners instead (ADR 0632): the
        // mosaic, or one still per camera, per THIS rule's policy.
        ...(alarmSource?.trackId !== undefined
          ? {
              trackId: alarmSource.trackId,
              ...(alarmSource.extraStills !== undefined && alarmSource.extraStills.length > 0
                ? {
                    extraStills: alarmSource.extraStills.map((x) => ({ ...x })),
                  }
                : {}),
            }
          : linkedOwners !== undefined
            ? {
                trackId: linkedOwners.trackId,
                ...(linkedOwners.extraStills.length > 0
                  ? {
                      extraStills: linkedOwners.extraStills.map((x) => ({
                        ...x,
                      })),
                    }
                  : {}),
                analysisTiles: linkedOwners.analysisTiles.map((x) => ({
                  ...x,
                })),
              }
            : subject.trackId !== undefined
              ? { trackId: subject.trackId }
              : {}),
        ...(linkedMedia !== undefined ? { linkedMedia } : {}),
        ...(subject.linkedCameraIds !== undefined &&
        subject.linkedCameraIds.length > 1 &&
        isLinkedSetSubject(subject)
          ? { linkedCameraIds: [...subject.linkedCameraIds] }
          : {}),
        ...(alarmSource?.eventId !== undefined
          ? { eventId: alarmSource.eventId }
          : hasEventMedia
            ? { eventId: subject.recordId }
            : {}),
        // Fall back to the sensor kind for device events (no detection class).
        className: subject.classNames[0] ?? subject.sensorKind ?? NC_UNCLASSED_SUBJECT,
        ...(subject.label !== undefined ? { label: subject.label } : {}),
        ...(subject.bbox !== undefined ? { bbox: subject.bbox } : {}),
        // Which SENTENCE this row gets — a recognised person and a read
        // plate are not the same phrase with a different noun in it.
        ...(subject.labelKind !== undefined ? { labelKind: subject.labelKind } : {}),
        ...(subject.confidence !== undefined ? { confidence: subject.confidence } : {}),
        zones: renderedZones,
        timestamp: subject.timestamp,
        // Frozen beside `timestamp`, never in place of it: the footage cut
        // is anchored on the moment the change HAPPENED, and this row may
        // drain minutes later.
        ...(subject.observedAt !== undefined ? { observedAt: subject.observedAt } : {}),
        ...(subject.occupancy !== undefined
          ? {
              occupancy: frozenOccupancy(
                rule,
                subject.occupancy,
                own.settings?.debugTools === true,
              ),
            }
          : {}),
        // Which half of the parcel's life — frozen here because it picks
        // the sentence at delivery time, and the row may drain days later.
        ...(subject.packagePhase !== undefined ? { packagePhase: subject.packagePhase } : {}),
        ...(subject.packagePossible === true ? { packagePossible: true } : {}),
        ...(subject.packagePhase === 'delivered' && subject.packageSeen !== undefined
          ? { packageSeenAt: subject.packageSeen.at }
          : {}),
        ...(own.settings?.debugTools === true ? frozenPackageDebug(subject) : {}),
        // SOUND — what was heard, frozen for `{{sounds}}` / `{{hitPercent}}`
        // / `{{db}}`. `hitPercent` is LEVEL mode only.
        ...(subject.audioWindow !== undefined
          ? {
              audio: {
                labels: subject.audioWindow.labels,
                ...(subject.audioWindow.mode === 'level'
                  ? { hitPercent: subject.audioWindow.hitPercent }
                  : {}),
                ...(subject.audioWindow.peakDbfs !== undefined
                  ? { peakDbfs: subject.audioWindow.peakDbfs }
                  : {}),
              },
            }
          : {}),
        // DEVICE-EVENT — the device's own token, for `{{eventType}}`.
        ...(subject.eventType !== undefined ? { eventType: subject.eventType } : {}),
        // DEVICE-EVENT — the state word (`unlocked`, `pressed`) for the title.
        ...frozenSensorState(told.sensorState, subject.eventType),
        ...frozenLockPrincipal(subject.lockPrincipal),
        ...frozenLockOpener({ ...subject, ...told }),
        ...(subject.sensorDwell !== undefined ? { sensorDwell: subject.sensorDwell } : {}),
        ...applianceCycleOf(subject, rule.conditions.applianceCycle),
        ...sensorOf(subject, (id) => host.sensorName(id)),
        ...(subject.systemEvent !== undefined ? { systemEvent: subject.systemEvent } : {}),
      },
    }
    // AI NARRATION, frozen exactly as the confirm policy is — and derived
    // from the ROW rather than the rule, because which of the three
    // questions is worth asking is a property of what this row descends
    // from (`rule-ai-policy.ts`). Identical for every target of this fire:
    // the WORD CAP is the one part the target decides, and it is resolved
    // at send time for that reason.
    const aiPolicy = frozenRuleAiPolicy(host.ruleAi.get(rule.id), base, isSystemEvent)
    const withAi: NcOutboxPayload = aiPolicy === undefined ? base : { ...base, ai: aiPolicy }
    // planning#1481: the rules that may cover this row freeze on it, and the row waits for them.
    // A combined alarm row (a system event carrying its source) is never held.
    const winners =
      subject.systemEvent?.alarmSource !== undefined
        ? []
        : coverWinnersFor({
            rule,
            rules: host.rules.list(),
            targetId: target.targetId,
            deviceId: subject.deviceId,
            // the rule's OWN priority (or the operator's per-target choice): a fault tier lowers
            // the delivery's, never the rule's, and a critical rule is never held
            priority: Math.max(
              rule.priority,
              rule.targetOverrides?.[target.targetId]?.priority ?? 0,
            ),
            ...(host.actionStepsOf !== undefined ? { actionStepsOf: host.actionStepsOf } : {}),
          })
    const gateOwner = gateOwnerOf(rule)
    const payload: NcOutboxPayload = {
      ...withAi,
      ...(winners.length === 0 ? {} : { replacers: winners }),
      ...(gateOwner === undefined ? {} : { gateOwner }),
    }
    return {
      ruleId: rule.id,
      targetId: target.targetId,
      deviceId: subject.deviceId,
      // Occupancy enqueues under `device-event` (a native `NcOutboxRecordKind`
      // + `NcHistoryRecordKind` member — no downgrade needed, unlike audio).
      recordKind: kind === 'occupancy-event' ? 'device-event' : kind,
      recordId: subject.recordId,
      ...(isTrackScoped && subject.trackId !== undefined ? { trackId: subject.trackId } : {}),
      // D692: a grouped row's dedup reference is its window key. Passed through, never
      // spelled here: `outboxEntryId` builds the id as for every other row (D694).
      ...(extras?.dedupRef !== undefined ? { dedupRef: extras.dedupRef } : {}),
      ...(winners.length > 0 ? { holdMs: coverHoldMs(winners) } : {}),
      payload,
    }
  })
}
/** What `resolveUserTargets` reads of the host — a spec supplies exactly this. */
export interface UserTargetsHost
  extends Pick<
    BuildEntriesHost,
    | 'logger'
    | 'now'
    | 'ownedTargetsAt'
    | 'ownedTargetsCache'
    | 'userFanoutUnavailableLogged'
    | 'userGrantsAt'
    | 'userGrantsCache'
  > {
  readonly deps: Pick<
    NotificationCenterDeps,
    'listUsers' | 'usersWhoSeeDevice' | 'getDeviceAccess' | 'getSharedTargetIds'
  > & {
    readonly dispatcher: Pick<
      NotificationCenterDeps['dispatcher'],
      'listTargets' | 'unreadableTargetHolders'
    >
  }
}

/**
 * The personal targets a rule's `targetUsers` resolve to for THIS device:
 * each addressed user contributes the enabled targets they own — but only
 * when the hub's access model says they may see the firing camera (the same
 * matcher the API enforces, `auth.usersWhoSeeDevice`; admin users always pass). A user must never be notified about a device they cannot
 * open.
 */
export async function resolveUserTargets(
  host: UserTargetsHost,
  rule: NcRule,
  deviceId: number,
): Promise<readonly NcRuleTarget[]> {
  const users = rule.targetUsers
  if (users === undefined || users.length === 0) return []
  const { listUsers, usersWhoSeeDevice } = host.deps
  if (listUsers === undefined || usersWhoSeeDevice === undefined) {
    if (!host.userFanoutUnavailableLogged) {
      host.userFanoutUnavailableLogged = true
      host.logger.warn('rule addresses users but the user fan-out deps are not wired', {
        meta: { ruleId: rule.id },
      })
    }
    return []
  }

  const now = host.now()
  if (host.userGrantsCache === null || now - host.userGrantsAt > 60_000) {
    host.userGrantsCache = await listUsers()
    host.userGrantsAt = now
  }
  if (host.ownedTargetsCache === null || now - host.ownedTargetsAt > 60_000) {
    const targets = await host.deps.dispatcher.listTargets()
    const owned = new Map<string, string[]>()
    for (const t of targets) {
      if (t.ownerUserId === undefined || !t.enabled) continue
      const list = owned.get(t.ownerUserId) ?? []
      list.push(t.id)
      owned.set(t.ownerUserId, list)
    }
    host.ownedTargetsCache = owned
    const unreadable = host.deps.dispatcher.unreadableTargetHolders?.() ?? []
    if (unreadable.length > 0) {
      // A partial catalog is used for this fan-out but not remembered: the next one reads again.
      for (const holder of unreadable) {
        host.logger.warn('owned targets read from a partial catalog: a holder is unreadable', {
          tags: { deviceId },
          meta: { addonId: holder.addonId, error: holder.error },
        })
      }
      host.ownedTargetsAt = Number.NEGATIVE_INFINITY
    } else {
      host.ownedTargetsAt = now
    }
  }
  // What each user may see is read FRESH for every fire, like the ownership: a changed
  // grant must take effect at once. A failed read fails closed (admins only).
  let visibleTo: ReadonlySet<string> | null = null
  try {
    visibleTo = new Set(await usersWhoSeeDevice(deviceId, users))
  } catch (error: unknown) {
    host.logger.warn(
      'who may see the device could not be read — non-admin users are not notified',
      {
        tags: { deviceId },
        meta: { error: error instanceof Error ? error.message : String(error) },
      },
    )
  }

  // Ownership is read FRESH for every fire: a revoked share must stop the
  // notification at once, so nothing here is cached (planning#946).
  let access: NcDeviceAccess | null = null
  let accessUnreadable = false
  if (host.deps.getDeviceAccess !== undefined) {
    try {
      access = await host.deps.getDeviceAccess(deviceId)
    } catch (error: unknown) {
      accessUnreadable = true
      host.logger.warn('device ownership could not be read — non-admin users are not notified', {
        tags: { deviceId },
        meta: { error: error instanceof Error ? error.message : String(error) },
      })
    }
  }
  // Shares are read FRESH for every fire, like the ownership: a revoked share stops it at once.
  const sharedTargets = new Map<string, readonly string[]>()
  const readShared = host.deps.getSharedTargetIds
  if (readShared !== undefined) {
    for (const userId of users) {
      try {
        sharedTargets.set(userId, await readShared(userId))
      } catch (error: unknown) {
        host.logger.warn('targets shared with a user could not be read: only their own are used', {
          tags: { deviceId },
          meta: { userId, error: error instanceof Error ? error.message : String(error) },
        })
      }
    }
  }
  return pickUserTargets({
    deviceId,
    users,
    grants: host.userGrantsCache,
    ownedTargets: host.ownedTargetsCache,
    sharedTargets,
    visibleTo,
    access,
    accessUnreadable,
    logger: host.logger,
  })
}
/**
 * One INFO line when a MUTED camera's event is dropped, bounded to one per
 * camera per window with the suppressed count folded into the next report —
 * identical shape to `reportNoMatch`, because the question an operator asks
 * is identical: "why did this camera not notify me?".
 */
export function reportMutedDrop(
  host: BuildEntriesHost,
  subject: NcRuleSubject,
  mutedDeviceId: number,
  kind: NcSubjectKind,
  now: number,
): void {
  const bucket = noMatchReportKey({
    deviceId: mutedDeviceId,
    kind,
    classNames: subject.classNames,
  })
  const last = host.lastMutedReportAt.get(bucket) ?? 0
  const suppressed = host.mutedSuppressed.get(bucket) ?? 0
  if (now - last < NO_MATCH_REPORT_INTERVAL_MS) {
    host.mutedSuppressed.set(bucket, suppressed + 1)
    return
  }
  host.lastMutedReportAt.set(bucket, now)
  host.mutedSuppressed.set(bucket, 0)
  // A linked set dropped because every camera that took its row is muted
  // is still the SENSOR's event: said on the sensor, naming those cameras.
  const rowsMuted =
    subject.linkedSensorId !== undefined && !host.deviceMutes.isMuted(subject.linkedSensorId)
  host.logger.info(
    subject.linkedSensorId === undefined
      ? 'notifications muted for this camera — event dropped before rule evaluation'
      : rowsMuted
        ? 'every camera that took its row is muted — sensor event dropped before rule evaluation'
        : 'notifications muted for this sensor — event dropped before rule evaluation',
    {
      tags: { deviceId: mutedDeviceId },
      meta: {
        kind,
        ...(rowsMuted ? { mutedRowCameraIds: [...(subject.mutedRowCameraIds ?? [])] } : {}),
        classes: subject.classNames,
        eventId: subject.recordId,
        ...(subject.trackId !== undefined ? { trackId: subject.trackId } : {}),
        ...(suppressed > 0 ? { alsoDroppedSinceLastReport: suppressed } : {}),
      },
    },
  )
}
/** See the call site. Bounded to one line per {@link noMatchReportKey} bucket
 *  per window — device, subject kind and class set, so one subject's verdict
 *  cannot stand in for another's on the same camera ([D390]). */
export function reportNoMatch(
  host: BuildEntriesHost,
  subject: NcRuleSubject,
  kind: NcSubjectKind,
  rejections: readonly string[],
  now: number,
): void {
  const bucket = noMatchReportKey({
    deviceId: subject.deviceId,
    kind,
    classNames: subject.classNames,
  })
  const last = host.lastNoMatchReportAt.get(bucket) ?? 0
  const suppressed = host.noMatchSuppressed.get(bucket) ?? 0
  if (now - last < NO_MATCH_REPORT_INTERVAL_MS) {
    host.noMatchSuppressed.set(bucket, suppressed + 1)
    return
  }
  host.lastNoMatchReportAt.set(bucket, now)
  host.noMatchSuppressed.set(bucket, 0)
  host.logger.info('event matched NO rule', {
    tags: { deviceId: subject.deviceId },
    meta: {
      kind,
      rejectedBy: rejections,
      classes: subject.classNames,
      ...(subject.confidence !== undefined ? { confidence: subject.confidence } : {}),
      ...(subject.zones.length > 0 ? { zones: subject.zones } : { zones: [] }),
      eventId: subject.recordId,
      ...(subject.trackId !== undefined ? { trackId: subject.trackId } : {}),
      ...(suppressed > 0 ? { alsoSuppressedSinceLastReport: suppressed } : {}),
    },
  })
}
/** How often a rule refused for an unread season / holiday says so (D49, D391). */
const UNREAD_MODES_REPORT_MS = 5 * 60_000

/**
 * A schedule that names a season or holiday while the site modes were never read refuses every
 * evaluation; the refusal is said, once per rule per window, never silently (planning#1137).
 */
function reportUnreadModes(host: BuildEntriesHost, rule: NcRule, subject: NcRuleSubject): void {
  if (!scheduleNamesUnreadModes(rule.schedule, host.scheduleSite?.())) return
  const key = `unread-modes:${rule.id}`
  const now = host.now()
  const last = host.lastNoMatchReportAt.get(key)
  if (last !== undefined && now - last < UNREAD_MODES_REPORT_MS) return
  host.lastNoMatchReportAt.set(key, now)
  host.logger.warn(
    'rule schedule names a season or holiday and the site modes are unread; refused',
    {
      tags: { deviceId: subject.deviceId },
      meta: { ruleId: rule.id, rule: rule.name },
    },
  )
}

/**
 * The report of ONE rule that did not match ONE subject — the plain path and the
 * grouped path (D692) share it, so a non-match is reported by one block.
 */
export function reportRuleNonMatch(
  host: BuildEntriesHost,
  rule: NcRule,
  subject: NcRuleSubject,
  kind: NcSubjectKind,
  evaluation: NcEvaluation,
  outcomes: NcRuleOutcome[],
  rejections: string[],
): void {
  // A branch that DROPS work silently logs it. `rule did not match` is a
  // DEBUG line and this hub does not run at debug, so a scene gate would
  // otherwise suppress every notification on a camera with no line
  // anywhere saying so — indistinguishable from the pipeline being dead.
  // What refused a rule of one person that waits on a service value is that person's alone.
  const said = isPersonallyGated(rule) ? undefined : evaluation.failedCondition
  if (said === 'scene') host.reportSceneSuppression(rule, subject)
  // A system event the rule IS about, dropped by one of its narrowing
  // filters. Legitimate — and it must not be silent: nine of the eleven
  // kinds on the operator's live rule were dropped this way for four
  // days without one line, and `rule did not match` below is DEBUG on a
  // hub that does not run at debug.
  if (evaluation.excludedBySystemEventFilter !== undefined) {
    host.reportSystemFilterExclusion(rule, subject, evaluation.excludedBySystemEventFilter)
  }
  if (evaluation.excludedByDeliveryMode === true) {
    host.logger.debug('rule matched but its delivery modes do not speak for this kind', {
      tags: { deviceId: subject.deviceId },
      meta: {
        ruleId: rule.id,
        rule: rule.name,
        kind: subject.systemEvent?.kind,
        eventId: subject.recordId,
      },
    })
  }
  if (said === 'schedule') reportUnreadModes(host, rule, subject)
  if (!isPersonallyGated(rule)) {
    rejections.push(`${rule.name}:${evaluation.failedCondition ?? 'unknown'}`)
  }
  outcomes.push({
    ruleId: rule.id,
    ruleName: rule.name,
    matched: false,
    ...(evaluation.failedCondition !== undefined
      ? { failedCondition: evaluation.failedCondition }
      : {}),
    cooldown: 'n/a',
    enqueued: 0,
    targetIds: [],
  })
  // The NAMED failing condition — the difference between "the rule is
  // wrong" and "the rule never ran". Without it a silent non-fire is
  // unanswerable (2026-07-30: a permissive probe rule did not fire and
  // there was no line anywhere saying why).
  host.logger.debug('rule did not match', {
    tags: { deviceId: subject.deviceId },
    meta: {
      ruleId: rule.id,
      rule: rule.name,
      kind,
      failed: evaluation.failedCondition ?? 'unknown',
      classes: subject.classNames,
      // Which way an opening moved — what a `sensorEdge` refusal refused.
      ...(subject.sensorEdge !== undefined ? { sensorEdge: subject.sensorEdge } : {}),
      // Which way a boolean sensor moved — what a `sensorTransition`
      // refusal refused (D640).
      ...(subject.sensorRaised !== undefined ? { sensorRaised: subject.sensorRaised } : {}),
      ...(subject.sensorRaisedForAlarm !== undefined
        ? { sensorRaisedForAlarm: subject.sensorRaisedForAlarm }
        : {}),
      // The OTHER device ids a device scope reads (D641): a sensor row is
      // included or excluded by the sensor as much as by its camera, and
      // `deviceId` alone cannot say which one a `devices`/`devicesExclude`
      // refusal was about.
      ...(subject.sourceDeviceId !== undefined ? { sourceDeviceId: subject.sourceDeviceId } : {}),
      ...(subject.linkedSensorId !== undefined ? { linkedSensorId: subject.linkedSensorId } : {}),
      // Provenance: which detection this verdict was about. Without it,
      // answering "why did I not get a notification for THAT event?"
      // means correlating timestamps by hand.
      eventId: subject.recordId,
      ...(subject.trackId !== undefined ? { trackId: subject.trackId } : {}),
    },
  })
}
