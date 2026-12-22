/**
 * `pipelineAnalytics.getTrackReviewTriage`: rank recent video tracks by how likely their class
 * is wrong, and sample a control group of non-suspects for the miss-rate check.
 *
 * One answer for every client. It ranks which tracks a reviewer should LOOK at first; a track
 * that scores zero is not "correct". A value the hub could not read is `null` or named in
 * `training.unreadable`: unknown is never "not in training" (D393). The signals that cannot be
 * evaluated from a slim row are listed in `signalsNotEvaluated`.
 */
import { z } from 'zod'

export const TRACK_REVIEW_MAX_HOURS = 24 * 14
export const TRACK_REVIEW_DEFAULT_HOURS = 72
export const TRACK_REVIEW_MAX_SUSPECTS = 100
export const TRACK_REVIEW_MAX_CONTROL = 50
/** Most camera ids one call may name. */
export const TRACK_REVIEW_MAX_IDS = 200
/** Most classes or sub-labels one call may name. */
export const TRACK_REVIEW_MAX_LIST = 50

export const TrackReviewTriageInputSchema = z.object({
  /** Window length ending now (default 72; a value over 336, or not positive, is REFUSED, not clamped). */
  hours: z.number().positive().max(TRACK_REVIEW_MAX_HOURS).optional(),
  deviceIds: z.array(z.number().int()).max(TRACK_REVIEW_MAX_IDS).optional(),
  /** Restrict to these track classes. */
  classes: z.array(z.string().max(64)).max(TRACK_REVIEW_MAX_LIST).optional(),
  /** Default 40, max 100. */
  maxSuspects: z.number().int().optional(),
  /** Default 15, max 50. */
  controlSize: z.number().int().optional(),
  /** Sub-labels to treat as confusable. */
  suspectLabels: z.array(z.string().max(64)).max(TRACK_REVIEW_MAX_LIST).optional(),
  /** Suspect threshold, default 3. */
  minScore: z.number().optional(),
  /** Default true: skip suspects that already have a frame in the retrain corpus. */
  excludeInTraining: z.boolean().optional(),
})
export type TrackReviewTriageInput = z.infer<typeof TrackReviewTriageInputSchema>

export const TriageSignalSchema = z.enum([
  'class-label-mismatch',
  'low-label-score',
  'suspect-label',
  'very-short',
  'few-observations',
  'tiny-subject',
  'static-subject',
  'class-changed',
])
export type TriageSignal = z.infer<typeof TriageSignalSchema>

export const TriageFeaturesSchema = z.object({
  trackId: z.string(),
  deviceId: z.number(),
  className: z.string(),
  label: z.string().nullable(),
  labelScore: z.number().nullable(),
  durationMs: z.number(),
  /** Slim rows carry no positions: unknown is `null`, never 0. */
  observations: z.number().nullable(),
  moved: z.boolean(),
  envelopeArea: z.number().nullable(),
  classes: z.array(z.string()),
  hasFace: z.boolean(),
  hasRider: z.boolean(),
  firstSeen: z.number(),
})
export type TriageFeatures = z.infer<typeof TriageFeaturesSchema>

export const ScoredTrackSchema = z.object({
  features: TriageFeaturesSchema,
  /** The camera's display name; absent when the camera list did not name it. */
  cameraName: z.string().optional(),
  /** Already has a frame in the retrain corpus, and in which collections; `null` = not found (see `training`). */
  inTraining: z.object({ collections: z.array(z.string()) }).nullable(),
  score: z.number(),
  signals: z.array(TriageSignalSchema),
})
export type ScoredTrack = z.infer<typeof ScoredTrackSchema>

export const TrackReviewTriageResultSchema = z.object({
  window: z.object({ hours: z.number(), cameras: z.number() }),
  fetched: z.object({
    tracks: z.number(),
    pages: z.number(),
    truncated: z.boolean(),
    truncatedBy: z.enum(['max-tracks', 'max-wall-time']).optional(),
    camerasComplete: z.number(),
  }),
  /** Requested `deviceIds` that are not enabled cameras: they were NOT read, named here instead of dropped silently. */
  skippedDeviceIds: z.array(z.number()),
  /** Set when the window was not walked whole: the ranking covers only what was read. */
  warning: z.string().nullable(),
  examined: z.number(),
  suspectCount: z.number(),
  /** Highest score first, ties by newest; capped at `maxSuspects`. */
  suspects: z.array(ScoredTrackSchema),
  /** Random non-suspects, for the miss-rate check. */
  control: z.array(ScoredTrackSchema),
  bySuspectLabel: z.record(z.string(), z.number()),
  /** Suspects left out because they already have a frame in the corpus. */
  skippedInTraining: z.number(),
  /** The corpus read stopped early: `inTraining: null` is then not proof. */
  trainingTruncated: z.boolean(),
  /** `read: false`: the corpus could not be read, so nothing was marked or skipped and `inTraining: null` means unknown. */
  training: z.object({
    read: z.boolean(),
    framesRead: z.number().nullable(),
    unreadable: z.string().nullable(),
  }),
  signalsNotEvaluated: z.array(TriageSignalSchema),
})
export type TrackReviewTriageResult = z.infer<typeof TrackReviewTriageResultSchema>
