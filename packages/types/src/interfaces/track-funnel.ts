/**
 * `pipelineAnalytics.getTrackFunnel`: why do events not become tracks, per camera.
 *
 * One answer for every client (the CLI MCP, the operator MCP, an admin view). A
 * value the hub could not read is `null` and the read is named in `unreadable`:
 * unknown is never 0 and never "clean" (D393). A refusal the hub keeps no record
 * of is `recorded: false`, and the server log lines are `logs.notAvailable`.
 */
import { z } from 'zod'

export const TRACK_FUNNEL_MAX_DAYS = 7

export const TrackFunnelInputSchema = z.object({
  /** A device id, or a camera name (resolved through `deviceManager.search`). */
  camera: z.union([z.number().int(), z.string().min(1)]),
  /** Local time of the event to drill into, `YYYY-MM-DD HH:mm[:ss]` in `timeZone`. */
  at: z.string().min(1).optional(),
  /** Or the notification (outbox) id, or the start of it. */
  notificationId: z.string().min(1).optional(),
  days: z.number().int().min(1).max(TRACK_FUNNEL_MAX_DAYS).optional(),
  /** Restrict the class steps to one detector class (e.g. `person`). */
  className: z.string().min(1).optional(),
  /** IANA zone `at` is written in; default: the hub process's. */
  timeZone: z.string().min(1).optional(),
  /** A motion episode counts as turned into a track when one starts within this long after it. */
  matchWindowSec: z.number().int().min(5).max(300).optional(),
  maxMotionEvents: z.number().int().positive().max(5000).optional(),
  maxObjectEvents: z.number().int().positive().max(5000).optional(),
  maxTracks: z.number().int().positive().max(2000).optional(),
  /** Closed tracks whose media index is probed (presence only, never bytes). */
  mediaSample: z.number().int().positive().max(100).optional(),
  /** Page of the unmatched-episodes list. */
  offset: z.number().int().nonnegative().optional(),
  limit: z.number().int().positive().max(100).optional(),
  /** Skip the fleet ledger read behind the comparison with the other cameras. */
  hints: z.boolean().optional(),
})
export type TrackFunnelInput = z.infer<typeof TrackFunnelInputSchema>

/** The current value of one named setting; `read: false` = the camera did not report it (never a guessed default). */
const FunnelSettingReadingSchema = z.object({
  key: z.string(),
  value: z.union([z.string(), z.number(), z.boolean()]).nullable(),
  read: z.boolean(),
})

const FunnelGateReasonSchema = z.object({
  reason: z.string(),
  meaning: z.string(),
  count: z.number().nullable(),
  sharePct: z.number().nullable(),
  /** Whether the hub keeps a record of this reason, or only a sampled log line. */
  recorded: z.boolean(),
  settings: z.array(FunnelSettingReadingSchema),
})

const FunnelNearestDecisionSchema = z.object({
  verdict: z.enum(['confirmed', 'suppressed', 'exhausted-fallback']),
  reason: z.string().nullable(),
  className: z.string(),
  deltaSec: z.number(),
  bestScore: z.number().nullable(),
  appliedMinConfidence: z.number().nullable(),
})

/** The nearest verdict, or the sentence saying why there is none. */
const FunnelNearestDecisionOrNoteSchema = z.union([z.string(), FunnelNearestDecisionSchema])

const FunnelClassSchema = z.object({
  className: z.string(),
  objectEvents: z.number(),
  objectEventSubjects: z.number(),
  candidates: z.number().nullable(),
  confirmed: z.number().nullable(),
  exhaustedFallback: z.number().nullable(),
  suppressed: z.number().nullable(),
  tracksBorn: z.number().nullable(),
  tracksParked: z.number().nullable(),
  mediaChecked: z.number(),
  mediaComplete: z.number(),
  conversionPct: z.object({
    candidateToPassedGate: z.number().nullable(),
    passedGateToTrack: z.number().nullable(),
    trackToCompleteMedia: z.number().nullable(),
  }),
})

const FunnelAroundSchema = z.object({
  interval: z.string(),
  motionEpisodes: z.number().nullable(),
  objectEvents: z.record(z.string(), z.number()).nullable(),
  tracks: z
    .array(
      z.object({
        trackId: z.string(),
        className: z.string(),
        firstSeen: z.string(),
        seconds: z.number(),
      }),
    )
    .nullable(),
  decisions: z
    .array(
      z.object({
        at: z.string(),
        className: z.string(),
        verdict: z.string(),
        reason: z.string().nullable(),
        bestScore: z.number().nullable(),
      }),
    )
    .nullable(),
  nearestDecision: FunnelNearestDecisionOrNoteSchema.nullable(),
})

const FunnelNotificationSchema = z.object({
  id: z.string(),
  firedAt: z.string(),
  rule: z.string(),
  status: z.string(),
  recordKind: z.string(),
  recordId: z.string(),
  trackId: z.string().nullable(),
  subject: z
    .object({
      className: z.string().optional(),
      confidence: z.number().optional(),
      timestamp: z.number().optional(),
      zones: z.array(z.string()).optional(),
    })
    .nullable(),
  /** `null` with `ruleUnreadable` set = the rule could not be read, not "no conditions". */
  ruleConditions: z.record(z.string(), z.unknown()).nullable(),
  ruleEnabled: z.boolean().nullable(),
  ruleUnreadable: z.string().nullable(),
  path: z.array(z.string()),
  around: FunnelAroundSchema,
})

const FunnelDrillDownSchema = z.object({
  notifications: z.discriminatedUnion('read', [
    z.object({ read: z.literal(false), reason: z.string() }),
    z.object({
      read: z.literal(true),
      scanned: z.number(),
      scanTruncated: z.boolean(),
      matchedBy: z.string(),
      found: z.number(),
      entries: z.array(FunnelNotificationSchema),
    }),
  ]),
  /** Set when no notification matched the requested instant: what surrounded it. */
  aroundRequested: FunnelAroundSchema.optional(),
})

export const TrackFunnelResultSchema = z.object({
  camera: z.object({ deviceId: z.number(), name: z.string().nullable() }),
  window: z.object({
    days: z.number(),
    since: z.string(),
    until: z.string(),
    sinceMs: z.number(),
    untilMs: z.number(),
    timeZone: z.string(),
    timeZoneNote: z.string(),
    matchWindowSec: z.number(),
  }),
  /** One line per read that failed; the fields it feeds are `null`. Empty = every read answered. */
  unreadable: z.array(z.string()),
  funnel: z.object({
    motion: z.object({
      episodesTotal: z.number().nullable(),
      episodesRead: z.number().nullable(),
      episodesWithTrack: z.number().nullable(),
      episodesWithDecisionNoTrack: z.number().nullable(),
      episodesNoDecision: z.number().nullable(),
      trackedPct: z.number().nullable(),
    }),
    objectEventsTotal: z.number().nullable(),
    objectEventsRead: z.number().nullable(),
    media: z.object({
      required: z.array(z.string()),
      sampled: z.number(),
      /** Sampled tracks whose media index could not be read. */
      unreadable: z.number(),
    }),
    classes: z.array(FunnelClassSchema),
    tracks: z.object({
      read: z.number().nullable(),
      truncated: z.boolean().nullable(),
      parkedPromoted: z.number().nullable(),
    }),
  }),
  whyNot: z.object({
    /** `null` = the birth-decision ledger could not be read. */
    birthCandidatesSuppressed: z.array(FunnelGateReasonSchema).nullable(),
    bornWithoutMeasurement: z.array(FunnelGateReasonSchema).nullable(),
    beforeAnyCandidate: z.object({
      unit: z.string(),
      count: z.number().nullable(),
      sharePct: z.number().nullable(),
      recorded: z.literal(false),
      possibleCauses: z.array(
        z.object({
          reason: z.string(),
          meaning: z.string(),
          settings: z.array(FunnelSettingReadingSchema),
          recorded: z.literal(false),
        }),
      ),
    }),
    cameraState: z.discriminatedUnion('read', [
      z.object({ read: z.literal(false), reason: z.string() }),
      z.object({
        read: z.literal(true),
        switchedOff: z.array(z.string()),
        detectionAssignment: z.string().nullable(),
        detection: z
          .object({
            phase: z.string(),
            configuredFps: z.number(),
            actualFps: z.number(),
            queueDepth: z.number(),
          })
          .nullable(),
        recordingMode: z.string().nullable(),
        note: z.string(),
      }),
    ]),
  }),
  matching: z.object({
    unmatchedEpisodes: z.object({
      total: z.number(),
      offset: z.number(),
      returned: z.number(),
      nextOffset: z.number().nullable(),
      events: z.array(
        z.object({
          at: z.string(),
          atMs: z.number(),
          trigger: z.string().nullable(),
          regions: z.number().nullable(),
          decisionsInWindow: z.number(),
          nearestDecision: FunnelNearestDecisionOrNoteSchema,
        }),
      ),
    }),
  }),
  /** The hub method does not read server log lines (they are not a record of this addon): said, not hidden. */
  logs: z.object({ notAvailable: z.string() }),
  ledger: z.object({
    capRows: z.number().optional(),
    retention: z.string().optional(),
    estimatedHorizonDays: z.number().nullable().optional(),
    coversWindow: z.boolean().nullable().optional(),
    cameraRows: z.number().nullable(),
    cameraRowsTruncated: z.boolean().nullable().optional(),
    cameraOldestRow: z.string().nullable().optional(),
    fleetRead: z.object({ read: z.literal(false), reason: z.string() }).optional(),
  }),
  comparison: z.object({
    comparedWith: z.string().optional(),
    items: z
      .array(z.object({ text: z.string(), settings: z.array(FunnelSettingReadingSchema) }))
      .optional(),
    skipped: z.string().optional(),
  }),
  drillDown: FunnelDrillDownSchema.optional(),
  notRecorded: z.array(z.string()),
})
export type TrackFunnelResult = z.infer<typeof TrackFunnelResultSchema>
