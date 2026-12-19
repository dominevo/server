/**
 * S5 (refactor spec 2026-07-22-post-analysis-maintainability-refactor):
 * the four DETECTION-knob sections of the pipeline-analytics global settings
 * form (`detection-sensitivity`, `confirmation-gate`, `tracking`,
 * `stationary-objects`) — extracted VERBATIM from the retired addon-level
 * schema literal in `index.ts`. Pure move, zero logic change: these are exactly the
 * sections `DETECTION_PIPELINE_SECTION_IDS` re-homes onto the Detection
 * pipeline tab. Split out of `settings-schema.ts` only to respect the
 * 800-line file cap.
 */
import type { ConfigSection } from '@dominevo/types'
import {
  CONFIRMATION_GATE_DEFAULTS,
  CONFIRMATION_GATE_KEYS,
  CONFIRMATION_GATE_MAX_MIN_CONFIDENCE,
} from './confirmation-gate-settings.js'
import { DETECTION_SENSITIVITY_DEFAULTS } from './detection-sensitivity-settings.js'
import { STILLNESS_BAR_MAX } from './pipeline/tracker/stillness-scale.js'
import { STATIONARY_DEFAULTS } from './stationary-settings.js'
import { STILLNESS_DEFAULTS } from './stillness-settings.js'
import { TRACKING_DEFAULTS } from './tracking-settings.js'

/** The detection-knob sections, in their original in-form order. */
export function buildDetectionSettingsSections(): readonly ConfigSection[] {
  return [
    {
      id: 'detection-sensitivity',
      title: 'Detection sensitivity',
      titleKey: 'post-analysis:detectionSettingsSections.s_detection-sensitivity.title',
      description:
        'Per-device tracking and event-emission tuning. Lower values produce more events; higher values suppress noise.',
      descriptionKey: 'post-analysis:detectionSettingsSections.s_detection-sensitivity.description',
      columns: 2,
      fields: [
        {
          type: 'number',
          key: 'minTrackAge',
          label: 'Min track age',
          labelKey:
            'post-analysis:detectionSettingsSections.s_detection-sensitivity.minTrackAge.label',
          description: 'Minimum tracker hits before a track is exposed to the event emitter.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_detection-sensitivity.minTrackAge.description',
          min: 0,
          step: 1,
          default: DETECTION_SENSITIVITY_DEFAULTS.minTrackAge,
        },
        {
          type: 'number',
          key: 'cooldownSec',
          label: 'Event cooldown',
          labelKey:
            'post-analysis:detectionSettingsSections.s_detection-sensitivity.cooldownSec.label',
          description: 'Minimum seconds between repeated events for the same track.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_detection-sensitivity.cooldownSec.description',
          min: 0.5,
          step: 0.5,
          default: DETECTION_SENSITIVITY_DEFAULTS.cooldownSec,
          unit: 's',
        },
        {
          type: 'number',
          key: 'minHits',
          label: 'Min detection hits',
          labelKey: 'post-analysis:detectionSettingsSections.s_detection-sensitivity.minHits.label',
          description: 'Minimum consecutive detection hits before a track is promoted to output.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_detection-sensitivity.minHits.description',
          min: 1,
          step: 1,
          default: DETECTION_SENSITIVITY_DEFAULTS.minHits,
        },
        {
          type: 'number',
          key: 'stationaryThresholdSec',
          label: 'Stationary threshold',
          labelKey:
            'post-analysis:detectionSettingsSections.s_detection-sensitivity.stationaryThresholdSec.label',
          description: 'Seconds without significant movement before a track is marked stationary.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_detection-sensitivity.stationaryThresholdSec.description',
          min: 0.5,
          step: 0.5,
          default: DETECTION_SENSITIVITY_DEFAULTS.stationaryThresholdSec,
          unit: 's',
        },
      ],
    },
    {
      id: 'confirmation-gate',
      title: 'Confirmation gate',
      titleKey: 'post-analysis:detectionSettingsSections.s_confirmation-gate.title',
      description:
        'Before a NEW track is born, re-run object detection on the hi-res native crop of the detection box. If the crop does not confirm a compatible object above the threshold, the birth is suppressed as a false positive. Fail-DEFERRED: a crop miss, unavailable inference, or a timeout leaves the birth UNDECIDED and looks again on later frames — it is not confirmed by default. Only an exhausted deferral with no crop at all lets a birth through unmeasured.',
      descriptionKey: 'post-analysis:detectionSettingsSections.s_confirmation-gate.description',
      columns: 2,
      fields: [
        {
          type: 'boolean',
          key: CONFIRMATION_GATE_KEYS.enabled,
          label: 'Confirm new tracks',
          description:
            'Re-detect the native crop before a birth. Off = every track is born from the low-res detection frame directly.',
          default: CONFIRMATION_GATE_DEFAULTS.enabled,
        },
        {
          type: 'slider',
          key: CONFIRMATION_GATE_KEYS.minConfidence,
          label: 'Min confirmation score',
          description:
            'Minimum re-detection score (0..1) required in the crop, class-compatible with the track, for a birth to be confirmed.',
          min: 0,
          max: CONFIRMATION_GATE_MAX_MIN_CONFIDENCE,
          step: 0.05,
          default: CONFIRMATION_GATE_DEFAULTS.minConfidence,
          showValue: true,
        },
        {
          type: 'slider',
          key: CONFIRMATION_GATE_KEYS.minCropPx,
          label: 'Min crop size',
          description:
            'Subject boxes smaller than this (longest side, detection-frame px) are too tiny to confirm reliably — the gate defers them and looks again as the subject approaches and the box grows. 0 = confirm every birth regardless of size.',
          min: 0,
          max: 256,
          step: 8,
          default: CONFIRMATION_GATE_DEFAULTS.minCropPx,
          showValue: true,
          unit: 'px',
        },
        {
          type: 'slider',
          key: CONFIRMATION_GATE_KEYS.timeoutMs,
          label: 'Confirmation timeout',
          description:
            'Per-ATTEMPT budget for crop fetch + re-detection. If it does not resolve in time the attempt ends undecided, so the frame path never stalls on inference.',
          min: 50,
          max: 2_000,
          step: 50,
          default: CONFIRMATION_GATE_DEFAULTS.timeoutMs,
          showValue: true,
          unit: 'ms',
        },
        {
          type: 'slider',
          key: CONFIRMATION_GATE_KEYS.maxDeferralMs,
          label: 'Max deferral',
          description:
            'How long an undecided birth may wait for a native crop before the gate decides on the sub-native fallback. Measured from the first attempt, so retries cannot push it out. 0 = decide on the first attempt.',
          min: 0,
          max: 10_000,
          step: 250,
          default: CONFIRMATION_GATE_DEFAULTS.maxDeferralMs,
          showValue: true,
          unit: 'ms',
        },
        {
          type: 'slider',
          key: CONFIRMATION_GATE_KEYS.maxAttempts,
          label: 'Max gate attempts',
          description:
            'How many times one birth may be put through the gate, the first attempt included. The deferral ends on this or on the max deferral, whichever comes first.',
          min: 1,
          max: 12,
          step: 1,
          default: CONFIRMATION_GATE_DEFAULTS.maxAttempts,
          showValue: true,
        },
      ],
    },
    {
      id: 'tracking',
      title: 'Tracking',
      titleKey: 'post-analysis:detectionSettingsSections.s_tracking.title',
      description:
        'Per-device tracker tuning: association, coasting, spawn floors, sub-floor continuation and detector-dropout handling. Use the deviceId-tagged logs (track started/lost/ended, frame processed) to measure the effect.',
      descriptionKey: 'post-analysis:detectionSettingsSections.s_tracking.description',
      columns: 2,
      fields: [
        {
          type: 'number',
          key: 'iouThreshold',
          label: 'IoU match threshold',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.iouThreshold.label',
          description:
            'Overlap required to match a (predicted) track to a detection. Higher = stricter.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.iouThreshold.description',
          min: 0,
          max: 1,
          step: 0.05,
          default: TRACKING_DEFAULTS.iouThreshold,
        },
        {
          type: 'number',
          key: 'maxMissedMs',
          label: 'Max coasting time',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.maxMissedMs.label',
          description:
            'How long (ms) a track may miss detections before it is dropped. Time-based so it behaves the same on a 5fps and a 23fps camera.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.maxMissedMs.description',
          min: 0,
          step: 100,
          default: TRACKING_DEFAULTS.maxMissedMs,
          unit: 'ms',
        },
        {
          type: 'number',
          key: 'minTrackAgeMs',
          label: 'Min track age',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.minTrackAgeMs.label',
          description:
            'A track must exist for at least this long (ms) before it can produce events — stops sub-second flicker fragments from becoming events.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.minTrackAgeMs.description',
          min: 0,
          step: 100,
          default: TRACKING_DEFAULTS.minTrackAgeMs,
          unit: 'ms',
        },
        {
          type: 'boolean',
          key: 'predictiveCoasting',
          label: 'Predictive coasting',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.predictiveCoasting.label',
          description:
            'Extrapolate a coasting track by its velocity so a moved object re-matches instead of spawning a duplicate.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.predictiveCoasting.description',
          default: TRACKING_DEFAULTS.predictiveCoasting,
        },
        {
          type: 'boolean',
          key: 'classGating',
          label: 'Class-consistent matching',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.classGating.label',
          description: 'Only match a detection to a track of the same class.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.classGating.description',
          default: TRACKING_DEFAULTS.classGating,
        },
        {
          type: 'boolean',
          key: 'dedupEnabled',
          label: 'Duplicate-track suppression',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.dedupEnabled.label',
          description:
            'Suppress and merge concurrent duplicate tracks. Stops one subject the detector double-fires (two boxes for one object, or a person misdetected as an animal) from becoming several time-overlapping tracks that each fire their own event. Off = legacy behaviour.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.dedupEnabled.description',
          default: TRACKING_DEFAULTS.dedupEnabled,
        },
        {
          type: 'number',
          key: 'dedupSpawnIou',
          label: 'Duplicate spawn IoU',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.dedupSpawnIou.label',
          description:
            'Overlap at/above which a NEW track is treated as a duplicate of a concurrent same-kind track and not created. High so two distinct subjects appearing close together are still tracked separately.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.dedupSpawnIou.description',
          min: 0,
          max: 1,
          step: 0.05,
          default: TRACKING_DEFAULTS.dedupSpawnIou,
        },
        {
          type: 'boolean',
          key: 'personAnimalDedup',
          label: 'Person/animal duplicate merge',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.personAnimalDedup.label',
          description:
            'Treat an animal track overlapping a person track as the same subject (a person in a crouching / bending pose is often misdetected as an animal). The person track wins.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.personAnimalDedup.description',
          default: TRACKING_DEFAULTS.personAnimalDedup,
        },
        {
          type: 'number',
          key: 'animalOverPersonMaxScore',
          label: 'Animal-over-person max score',
          labelKey:
            'post-analysis:detectionSettingsSections.s_tracking.animalOverPersonMaxScore.label',
          description:
            'A low-confidence animal detection (score below this) sitting on a concurrent person track is suppressed — the common person-in-odd-pose false animal.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.animalOverPersonMaxScore.description',
          min: 0,
          max: 1,
          step: 0.05,
          default: TRACKING_DEFAULTS.animalOverPersonMaxScore,
        },
        {
          type: 'number',
          key: 'animalOverPersonIou',
          label: 'Animal-over-person IoU',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.animalOverPersonIou.label',
          description:
            'Overlap with a concurrent person track that triggers the low-confidence animal spawn suppression.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.animalOverPersonIou.description',
          min: 0,
          max: 1,
          step: 0.05,
          default: TRACKING_DEFAULTS.animalOverPersonIou,
        },
        {
          type: 'boolean',
          key: 'dropoutSkipEnabled',
          label: 'Detector-dropout skip',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.dropoutSkipEnabled.label',
          description:
            'Skip frames where detections suddenly drop to zero (likely a detector glitch) to protect coasting tracks.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.dropoutSkipEnabled.description',
          default: TRACKING_DEFAULTS.dropoutSkipEnabled,
        },
        {
          type: 'number',
          key: 'dropoutMaxSkipFrames',
          label: 'Dropout max skip frames',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.dropoutMaxSkipFrames.label',
          description:
            'Max consecutive all-zero frames absorbed as a glitch before the scene is treated as genuinely empty.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.dropoutMaxSkipFrames.description',
          min: 0,
          step: 1,
          default: TRACKING_DEFAULTS.dropoutMaxSkipFrames,
        },
        {
          type: 'boolean',
          key: 'classVotingEnabled',
          label: 'Per-track class voting',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.classVotingEnabled.label',
          description:
            'Report a track’s class by a confidence-weighted majority over its whole life instead of the latest frame — a person read as an animal on a single crouch/bend frame keeps the person label.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.classVotingEnabled.description',
          default: TRACKING_DEFAULTS.classVotingEnabled,
        },
        {
          type: 'number',
          key: 'classVoteMinFraction',
          label: 'Class-vote min fraction',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.classVoteMinFraction.label',
          description:
            'The winning class must hold at least this fraction of a track’s total vote weight to override the latest frame; below it the latest frame wins (so a genuine mid-life reclassification is not frozen out).',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.classVoteMinFraction.description',
          min: 0,
          max: 1,
          step: 0.05,
          default: TRACKING_DEFAULTS.classVoteMinFraction,
        },
        {
          type: 'boolean',
          key: 'perClassMinScoreEnabled',
          label: 'Per-class spawn confidence',
          labelKey:
            'post-analysis:detectionSettingsSections.s_tracking.perClassMinScoreEnabled.label',
          description:
            'Require a per-class minimum detection score before a NEW track is created. Kills static-object / reflection false spawns from the FP-prone classes. An already-tracked object still matches on a low-confidence frame.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.perClassMinScoreEnabled.description',
          default: TRACKING_DEFAULTS.perClassMinScoreEnabled,
        },
        {
          type: 'number',
          key: 'minScorePerson',
          label: 'Min spawn score — person',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.minScorePerson.label',
          description: 'Minimum score to spawn a person track. 0 keeps person fully sensitive.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.minScorePerson.description',
          min: 0,
          max: 1,
          step: 0.05,
          default: TRACKING_DEFAULTS.minScorePerson,
        },
        {
          type: 'number',
          key: 'minScoreAnimal',
          label: 'Min spawn score — animal',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.minScoreAnimal.label',
          description:
            'Minimum score to spawn an animal track (FP-prone — a higher floor drops low-confidence static-object false animals).',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.minScoreAnimal.description',
          min: 0,
          max: 1,
          step: 0.05,
          default: TRACKING_DEFAULTS.minScoreAnimal,
        },
        {
          type: 'number',
          key: 'minScoreVehicle',
          label: 'Min spawn score — vehicle',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.minScoreVehicle.label',
          description:
            'Minimum score to spawn a vehicle track (FP-prone — a higher floor drops low-confidence false vehicles).',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.minScoreVehicle.description',
          min: 0,
          max: 1,
          step: 0.05,
          default: TRACKING_DEFAULTS.minScoreVehicle,
        },
        {
          type: 'boolean',
          key: 'confirmBypassEnabled',
          label: 'Fast high-confidence confirm',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.confirmBypassEnabled.label',
          description:
            'Let a single very-high-confidence detection confirm a track for events before it reaches the min-hits gate, so a fast subject crossing in 1-2 frames (a passing car) still registers. Off by default (strict N-hit confirmation).',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.confirmBypassEnabled.description',
          default: TRACKING_DEFAULTS.confirmBypassEnabled,
        },
        {
          type: 'number',
          key: 'confirmBypassScore',
          label: 'Fast-confirm score',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.confirmBypassScore.label',
          description:
            'Score at/above which a detection confirms its track immediately, bypassing min-hits. Only used when fast high-confidence confirm is on.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.confirmBypassScore.description',
          min: 0,
          max: 1,
          step: 0.05,
          default: TRACKING_DEFAULTS.confirmBypassScore,
        },
        {
          type: 'number',
          key: 'byteTrackLowIouThreshold',
          label: 'Sub-floor recovery IoU',
          labelKey:
            'post-analysis:detectionSettingsSections.s_tracking.byteTrackLowIouThreshold.label',
          description:
            'The IoU a sub-floor box needs with a moving tracklet’s prediction to re-attach it. Which boxes count as sub-floor is decided by the "keep tracks through low-confidence frames" option below.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.byteTrackLowIouThreshold.description',
          min: 0,
          max: 1,
          step: 0.05,
          default: TRACKING_DEFAULTS.byteTrackLowIouThreshold,
        },
        {
          type: 'boolean',
          key: 'lowScoreContinuationEnabled',
          label: 'Keep tracks through low-confidence frames',
          labelKey:
            'post-analysis:detectionSettingsSections.s_tracking.lowScoreContinuationEnabled.label',
          description:
            'Boxes below the class confidence floor may keep an EXISTING track alive while the detector is unsure, so a person read at 0.5 for a few seconds keeps one id instead of splitting. They never start a track and never produce events, notifications or snapshots.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.lowScoreContinuationEnabled.description',
          default: TRACKING_DEFAULTS.lowScoreContinuationEnabled,
        },
        {
          type: 'number',
          key: 'lowScoreContinuationFloor',
          label: 'Low-confidence continuation floor',
          labelKey:
            'post-analysis:detectionSettingsSections.s_tracking.lowScoreContinuationFloor.label',
          description:
            'Score at or above which a box the class floor dropped still counts as evidence that a tracked subject is there. Only used with the option above.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.lowScoreContinuationFloor.description',
          min: 0,
          max: 1,
          step: 0.05,
          default: TRACKING_DEFAULTS.lowScoreContinuationFloor,
        },
        {
          type: 'boolean',
          key: 'trackingTape',
          label: 'Record the track history (kept 1 day)',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.trackingTape.label',
          description:
            'Write, continuously, what the tracker is given on this camera — boxes, classes, scores, before the tracker decides — and the ids it produced, never pixels, so a track that went wrong can be promoted and kept as a test case within a day. About 43–72 MB per day per camera on the Artifacts location. Off by default; Events → Debug → Tapes shows what each recording camera costs.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.trackingTape.description',
          default: TRACKING_DEFAULTS.trackingTape,
        },
        {
          type: 'boolean',
          key: 'minSpawnAreaEnabled',
          label: 'Minimum spawn size',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.minSpawnAreaEnabled.label',
          description:
            'Require a new track’s box to cover at least a minimum fraction of the frame before it is created — stops tiny far-field / vanishing-point blips from spawning full tracks. An already-tracked subject that shrinks into the distance is unaffected.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.minSpawnAreaEnabled.description',
          default: TRACKING_DEFAULTS.minSpawnAreaEnabled,
        },
        {
          type: 'number',
          key: 'minSpawnAreaFracPerson',
          label: 'Min spawn area — person',
          labelKey:
            'post-analysis:detectionSettingsSections.s_tracking.minSpawnAreaFracPerson.label',
          description:
            'Smallest person box (as a fraction of the frame area) allowed to start a NEW track. 0 = ungated. Conservative default (0.0005 = 0.05% of frame) drops only vanishing-point noise. Raise on cameras with a distant road / horizon.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.minSpawnAreaFracPerson.description',
          min: 0,
          max: 1,
          step: 0.0005,
          default: TRACKING_DEFAULTS.minSpawnAreaFracPerson,
        },
        {
          type: 'number',
          key: 'minSpawnAreaFracAnimal',
          label: 'Min spawn area — animal',
          labelKey:
            'post-analysis:detectionSettingsSections.s_tracking.minSpawnAreaFracAnimal.label',
          description:
            'Smallest animal box (fraction of frame area) allowed to start a NEW track. 0 = ungated (animal already has a spawn-score floor).',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.minSpawnAreaFracAnimal.description',
          min: 0,
          max: 1,
          step: 0.0005,
          default: TRACKING_DEFAULTS.minSpawnAreaFracAnimal,
        },
        {
          type: 'number',
          key: 'minSpawnAreaFracVehicle',
          label: 'Min spawn area — vehicle',
          labelKey:
            'post-analysis:detectionSettingsSections.s_tracking.minSpawnAreaFracVehicle.label',
          description:
            'Smallest vehicle box (fraction of frame area) allowed to start a NEW track. 0 = ungated (vehicle already has a spawn-score floor).',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.minSpawnAreaFracVehicle.description',
          min: 0,
          max: 1,
          step: 0.0005,
          default: TRACKING_DEFAULTS.minSpawnAreaFracVehicle,
        },
        {
          type: 'boolean',
          key: 'classGroupAssoc',
          label: 'Person/animal group matching',
          labelKey: 'post-analysis:detectionSettingsSections.s_tracking.classGroupAssoc.label',
          description:
            'Let a detection that flips between person and animal for a frame (a crouching / bending person is often read as an animal) re-match its existing track instead of spawning a concurrent animal track. A flip is the same subject in the same place, weakly read: the cross-class match happens only on the strict predicted-box pass and only for a full-frame box below the "animal over person max score" bar — a confident animal beside a person, or a person beside an animal, is its own subject and keeps its own track. The reported class is still decided by the per-track class vote.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.classGroupAssoc.description',
          default: TRACKING_DEFAULTS.classGroupAssoc,
        },
        {
          type: 'number',
          key: 'zoneMembershipMinOverlap',
          label: 'Zone membership minimum overlap',
          labelKey:
            'post-analysis:detectionSettingsSections.s_tracking.zoneMembershipMinOverlap.label',
          description:
            'How much of a detection box must fall inside a zone for the detection to be STAMPED with it — as a fraction of the BOX area, not of the zone. Same bar for live tracks and parked (stationary) occupancy. 0 stamps on any touch, which is what let a plant brushing a zone by 6% fire a "person on the doorstep" rule. Only a stamped zone can match a zone-scoped notification rule. Read the "zone membership stamped on event" log line to choose the value: it prints the achieved percentage per zone.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_tracking.zoneMembershipMinOverlap.description',
          min: 0,
          max: 1,
          step: 0.05,
          default: TRACKING_DEFAULTS.zoneMembershipMinOverlap,
        },
      ],
    },
    {
      id: 'stationary-objects',
      title: 'Stationary objects',
      titleKey: 'post-analysis:detectionSettingsSections.s_stationary-objects.title',
      tab: 'analytics',
      description:
        'Parked / idle object suppression — keeps a stopped car from re-spawning tracks and re-flooding events. Per-device overrides on each camera. Defaults match today’s behaviour.',
      descriptionKey: 'post-analysis:detectionSettingsSections.s_stationary-objects.description',
      columns: 2,
      fields: [
        {
          type: 'boolean',
          key: 'stationarySuppressionEnabled',
          label: 'Suppress parked objects',
          labelKey:
            'post-analysis:detectionSettingsSections.s_stationary-objects.stationarySuppressionEnabled.label',
          description:
            'Promote a stopped object to a lightweight registry entry and suppress its detections from re-spawning tracks. Off = every parked object keeps spawning normal tracks on this camera.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_stationary-objects.stationarySuppressionEnabled.description',
          default: STATIONARY_DEFAULTS.stationarySuppressionEnabled,
        },
        {
          type: 'slider',
          key: 'suppressIou',
          label: 'Suppress IoU',
          labelKey:
            'post-analysis:detectionSettingsSections.s_stationary-objects.suppressIou.label',
          description:
            'Overlap at/above which a detection is the SAME parked object (unmoved) → its spawn is suppressed. Lower can suppress genuine new tracks near a parked object.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_stationary-objects.suppressIou.description',
          min: 0.3,
          max: 0.9,
          step: 0.05,
          default: STATIONARY_DEFAULTS.suppressIou,
          showValue: true,
        },
        {
          type: 'slider',
          key: 'wakeAssocIou',
          label: 'Wake / associate IoU',
          labelKey:
            'post-analysis:detectionSettingsSections.s_stationary-objects.wakeAssocIou.label',
          description:
            'Minimum overlap for a detection to be treated as a parked entry’s OWN object (confirm or wake it). Too low lets a passing object wake a parked entry (re-flood); too high can miss the real departure.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_stationary-objects.wakeAssocIou.description',
          min: 0.02,
          max: 0.5,
          step: 0.02,
          default: STATIONARY_DEFAULTS.wakeAssocIou,
          showValue: true,
        },
        {
          type: 'slider',
          key: 'sessionStillnessWindowMs',
          label: 'Session stillness window',
          labelKey:
            'post-analysis:detectionSettingsSections.s_stationary-objects.sessionStillnessWindowMs.label',
          description:
            'How long (ms) a tracked object must stay put before it stops holding a motion session open. It creates nothing: a parked object becomes an entry by being seen repeatedly in the same place, not by one track surviving this long.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_stationary-objects.sessionStillnessWindowMs.description',
          min: 5_000,
          max: 120_000,
          step: 1_000,
          default: STATIONARY_DEFAULTS.sessionStillnessWindowMs,
          showValue: true,
          unit: 's',
          displayScale: 1000,
        },
        {
          type: 'slider',
          key: 'entryTtlMs',
          label: 'Observed-time TTL',
          labelKey: 'post-analysis:detectionSettingsSections.s_stationary-objects.entryTtlMs.label',
          description:
            'Retire a parked entry after this much OBSERVED (frames-flowing) time without a confirming detection — the object was removed while watched, or a long occlusion.',
          descriptionKey:
            'post-analysis:detectionSettingsSections.s_stationary-objects.entryTtlMs.description',
          min: 60_000,
          max: 1_800_000,
          step: 30_000,
          default: STATIONARY_DEFAULTS.entryTtlMs,
          showValue: true,
          unit: 's',
          displayScale: 1000,
        },
      ],
    },
    buildStillnessScaleSection(),
  ]
}

/**
 * The per-camera STILLNESS SCALE — one measured number plus its provenance.
 *
 * Its own section rather than a field on `detection-sensitivity` because the
 * two answer different questions: `stationaryThresholdSec` is HOW LONG a
 * settled subject must stay settled, which is an operator preference; this is
 * HOW SLOW counts as settled, which is a fact about the camera and is
 * measured. Mixing them is how a measurement ends up being guessed at.
 */
function buildStillnessScaleSection(): ConfigSection {
  return {
    id: 'stillness-scale',
    title: 'Stillness scale (per camera)',
    titleKey: 'post-analysis:stillnessScaleSection.s_stillness-scale.title',
    description:
      'How slowly a subject has to move on THIS camera before it counts as settled. A camera looking down a 30 m driveway and one watching a doorway two metres away disagree about this by more than an order of magnitude, so one fleet-wide number cannot be right for both. Leave it at 0 and the camera behaves exactly as it always has (a flat 2 px-per-update bar). Run the `stillness.calibrate` action to measure it from the camera’s own recorded tracks — the run reports what it measured and REFUSES, with a reason, when the evidence is too thin.',
    descriptionKey: 'post-analysis:stillnessScaleSection.s_stillness-scale.description',
    columns: 1,
    fields: [
      {
        type: 'number',
        key: 'stillnessSpeedFracPerSec',
        label: 'Stillness speed bar',
        labelKey:
          'post-analysis:stillnessScaleSection.s_stillness-scale.stillnessSpeedFracPerSec.label',
        description:
          'Centroid speed, as a fraction of the subject’s OWN box diagonal, per second, at or below which the subject is not travelling. Subject-relative, so perspective is already divided out; per second, so an irregular on-motion cadence cannot masquerade as speed. 0 = not calibrated (the shipped absolute bar decides, exactly as before). Live reference: 0.0136 on a close, mostly-parked view; 0.3081 on a far view whose subjects only transit.',
        descriptionKey:
          'post-analysis:stillnessScaleSection.s_stillness-scale.stillnessSpeedFracPerSec.description',
        min: 0,
        max: STILLNESS_BAR_MAX,
        step: 0.001,
        default: STILLNESS_DEFAULTS.stillnessSpeedFracPerSec,
      },
      {
        type: 'text',
        key: 'stillnessCalibrationNote',
        label: 'Last calibration',
        labelKey:
          'post-analysis:stillnessScaleSection.s_stillness-scale.stillnessCalibrationNote.label',
        description:
          'What the last run measured, from how many samples and tracks, and what it chose — or which named reason it refused for. Display only.',
        descriptionKey:
          'post-analysis:stillnessScaleSection.s_stillness-scale.stillnessCalibrationNote.description',
        default: STILLNESS_DEFAULTS.stillnessCalibrationNote,
        readonlyField: true,
      },
      {
        // The action was reachable only through the API until now, which made
        // a per-camera measurement something an operator could not run on the
        // camera they were looking at. `includeDeviceId` is what lets an addon
        // action sit on a device form at all: the camera is context, not a
        // value anyone types.
        type: 'addon-action-button',
        key: '__stillness-calibrate',
        addonId: 'pipeline-analytics',
        action: 'stillness.calibrate',
        label: 'Calibrate from this camera',
        labelKey:
          'post-analysis:stillnessScaleSection.s_stillness-scale.__stillness-calibrate.label',
        description:
          'Measure this camera’s own recent tracks and WRITE the bar above from them. It refuses — with a reason, and without writing — when the evidence is too thin: no tracks, too few tracks, too few samples, or no movement to scale against. The reading it took is left in “Last calibration” either way, so a refusal is as legible as a result.',
        descriptionKey:
          'post-analysis:stillnessScaleSection.s_stillness-scale.__stillness-calibrate.description',
        buttonLabel: 'Calibrate now',
        variant: 'primary',
        includeDeviceId: true,
        // `apply` is explicit: reading the camera and WRITING a threshold are
        // different enough in consequence that the button says which it did.
        paramsStatic: { apply: true },
        confirmMessage:
          'Measure this camera’s recent tracks and overwrite its stillness bar with what they show?',
        successMessage: '{note}',
      },
    ],
  }
}
