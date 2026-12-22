/**
 * `pipelineAnalytics.getTimelineAudit`: the Timeline's events for chosen cameras over N days —
 * does each event have its images, and is its time span on a recording?
 *
 * Read-only and bounded. Events are the camera's tracks (the Timeline's rows), paged up to
 * `maxEventsPerCamera`; the media index (no bytes) is read for an even sample of at most
 * `mediaSamplePerCamera` closed tracks; recording coverage is ONE availability read per camera
 * for the whole window. Nothing is reported as "absent" when it could not be read: an unreadable
 * media index or recorder answer is `null` plus a reason (D393).
 */
import { z } from 'zod'

export const TIMELINE_MEDIA_KINDS = ['thumbnail', 'keyFrame', 'firstFrame', 'lastFrame'] as const
export const TimelineMediaKindSchema = z.enum(TIMELINE_MEDIA_KINDS)
export type TimelineMediaKind = z.infer<typeof TimelineMediaKindSchema>

export const TimelineAuditInputSchema = z.object({
  deviceIds: z.array(z.number().int()).min(1).max(8),
  /** Window length ending now (default 1, max 14). */
  days: z.number().positive().max(14).optional(),
  /** Tracks read per camera, newest first (default 300, max 1000). */
  maxEventsPerCamera: z.number().int().positive().max(1000).optional(),
  /** Closed tracks whose media index is read per camera, evenly sampled (default 100, max 200). */
  mediaSamplePerCamera: z.number().int().positive().max(200).optional(),
  /** Kinds a closed track must have to count as complete (default thumbnail, firstFrame, lastFrame). */
  requiredKinds: z.array(TimelineMediaKindSchema).min(1).optional(),
  /** Recording gaps shorter than this are not reported, in seconds (default 60, max 3600). */
  minGapSec: z.number().positive().max(3600).optional(),
  /** Page of the failing-events list. */
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().max(100).optional(),
})
export type TimelineAuditInput = z.infer<typeof TimelineAuditInputSchema>

export const TimelineCoverageReasonSchema = z.enum([
  'no-recording-at-all',
  'before-first-segment',
  'after-last-segment',
  'gap',
])

const TimelineProblemSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('media'),
    missing: z.array(TimelineMediaKindSchema),
    reason: z.string(),
  }),
  z.object({ kind: z.literal('media-unreadable'), reason: z.string() }),
  z.object({
    kind: z.literal('recording'),
    reason: TimelineCoverageReasonSchema,
    coveredFraction: z.number(),
  }),
])
export type TimelineProblem = z.infer<typeof TimelineProblemSchema>

export const TimelineFailingEventSchema = z.object({
  deviceId: z.number(),
  /** First 8 characters of the track id. */
  trackId: z.string(),
  fullTrackId: z.string(),
  className: z.string(),
  firstSeen: z.number(),
  lastSeen: z.number(),
  problems: z.array(TimelineProblemSchema),
})
export type TimelineFailingEvent = z.infer<typeof TimelineFailingEventSchema>

const TimelineRecordingGapSchema = z.object({
  start: z.number(),
  end: z.number(),
  durationSec: z.number(),
  events: z.number(),
})

const TimelineRecordingSummarySchema = z.discriminatedUnion('read', [
  z.object({ read: z.literal(false), reason: z.string() }),
  z.object({
    read: z.literal(true),
    eventsCovered: z.number(),
    eventsUncovered: z.number(),
    coveredPct: z.number().nullable(),
    uncoveredReasons: z.record(z.string(), z.number()),
    gapsWithEvents: z.array(TimelineRecordingGapSchema),
    note: z.string().optional(),
  }),
])

export const TimelineCameraSummarySchema = z.object({
  deviceId: z.number(),
  /** Set when the camera's events could not be read: every other field is then `null`. */
  error: z.string().nullable(),
  events: z.number().nullable(),
  open: z.number().nullable(),
  eventsTruncated: z.boolean().nullable(),
  media: z
    .object({
      checked: z.number(),
      sampled: z.boolean(),
      unreadable: z.number(),
      completePct: z.number().nullable(),
      presentPct: z.record(z.string(), z.number().nullable()),
    })
    .nullable(),
  recording: TimelineRecordingSummarySchema.nullable(),
  failingEvents: z.number(),
})
export type TimelineCameraSummary = z.infer<typeof TimelineCameraSummarySchema>

export const TimelineAuditResultSchema = z.object({
  window: z.object({ days: z.number(), since: z.number(), until: z.number() }),
  requiredKinds: z.array(TimelineMediaKindSchema),
  note: z.string(),
  cameras: z.array(TimelineCameraSummarySchema),
  failing: z.object({
    total: z.number(),
    offset: z.number(),
    returned: z.number(),
    nextOffset: z.number().nullable(),
    events: z.array(TimelineFailingEventSchema),
  }),
})
export type TimelineAuditResult = z.infer<typeof TimelineAuditResultSchema>
