/**
 * `pipelineAnalytics.getOccupancyAudit`: why did a zone's occupancy flip, and was it real?
 *
 * One answer for every client. A value the hub could not read is `null` or named in
 * `unreadable`: unknown is never 0 and never "clean" (D393). What the hub cannot know is
 * listed in `notAvailable`, never filled in; the server log lines are `logs.notAvailable`.
 * The answer reports facts and proposes no change.
 */
import { z } from 'zod'

export const OCCUPANCY_AUDIT_MAX_HOURS = 168

export const OccupancyAuditInputSchema = z.object({
  /** A device id, or a camera name (resolved through `deviceManager.search`). */
  camera: z.union([z.number().int(), z.string().min(1)]),
  /** A zone id or name; optional when the camera has one zone. */
  zone: z.string().min(1).optional(),
  /** Restrict to one object class (e.g. `vehicle`). */
  className: z.string().min(1).optional(),
  /** Window length, ending now (default 24, max 168). */
  hours: z.number().int().min(1).max(OCCUPANCY_AUDIT_MAX_HOURS).optional(),
  /** Centre the window on this local time, `YYYY-MM-DD HH:mm[:ss]` in `timeZone`; with `aroundMinutes`. */
  at: z.string().min(1).optional(),
  aroundMinutes: z.number().int().min(1).max(720).optional(),
  /** IANA zone `at` is written in; default: the hub process's. */
  timeZone: z.string().min(1).optional(),
  /** Flips analysed in detail, newest first (default 25, max 60). */
  maxFlips: z.number().int().min(1).max(60).optional(),
})
export type OccupancyAuditInput = z.infer<typeof OccupancyAuditInputSchema>

export const OccupancyFlipVerdictKindSchema = z.enum([
  'occlusion',
  'registry-churn',
  'short-track',
  'registry-promotion',
  'likely-real',
  'undetermined',
])
export type OccupancyFlipVerdictKind = z.infer<typeof OccupancyFlipVerdictKindSchema>

const OccupancyRegistryEventSchema = z.object({
  kind: z.enum([
    'promoted',
    'retired',
    'departure-strikes',
    'strike-armed',
    'confirmation-look',
    'promotion-absorbed',
  ]),
  atMs: z.number(),
  entryId: z.string().nullable(),
  className: z.string().nullable(),
  cause: z.string().nullable(),
  reason: z.string().nullable(),
  absentReads: z.number().nullable(),
  strikeAgeMs: z.number().nullable(),
  parkedForMs: z.number().nullable(),
  armedBy: z.string().nullable(),
  look: z.string().nullable(),
  message: z.string(),
})

const OccupancyFlipSchema = z.object({
  at: z.string(),
  atMs: z.number(),
  /** `notification`: the exact committed edge; `series`: a 5-minute bucket only. */
  source: z.enum(['notification', 'series']),
  edge: z.enum(['occupied', 'free', 'flicker']),
  className: z.string().nullable(),
  firedNotifications: z.array(
    z.object({
      rule: z.string(),
      deliveries: z.number(),
      statuses: z.array(z.string()),
      firedAt: z.string(),
    }),
  ),
  occluders: z.array(
    z.object({ trackId: z.string(), className: z.string(), from: z.string(), to: z.string() }),
  ),
  sameClassTracks: z.array(
    z.object({ trackId: z.string(), className: z.string(), seconds: z.number() }),
  ),
  registryNear: z.array(OccupancyRegistryEventSchema),
  verdict: z.object({
    verdict: OccupancyFlipVerdictKindSchema,
    evidence: z.array(z.string()),
    /** What would have settled it and was not reachable. */
    missing: z.array(z.string()),
  }),
})

export const OccupancyAuditResultSchema = z.object({
  camera: z.object({ deviceId: z.number(), name: z.string().nullable() }),
  zone: z.object({ id: z.string(), name: z.string() }),
  window: z.object({
    from: z.string(),
    to: z.string(),
    fromMs: z.number(),
    toMs: z.number(),
    timeZone: z.string(),
    timeZoneNote: z.string(),
  }),
  classes: z.array(z.string()),
  /** The reads that failed, by name and reason: what they would have said is unknown. */
  unreadable: z.array(z.string()),
  now: z.object({
    read: z.boolean(),
    occupancy: z
      .object({ total: z.number(), byClass: z.record(z.string(), z.number()) })
      .nullable(),
    parkedEntriesInZone: z.array(
      z.object({
        entryId: z.string(),
        className: z.string(),
        firstSeen: z.string(),
        parkedSince: z.string(),
        lastConfirmed: z.string(),
      }),
    ),
  }),
  /** The notification rules that listen to this zone; `null` when the rules could not be read. */
  rules: z
    .array(
      z.object({
        ruleId: z.string(),
        name: z.string(),
        enabled: z.boolean().nullable(),
        op: z.string().nullable(),
        className: z.string().nullable(),
        count: z.number().nullable(),
        sustainSeconds: z.number().nullable(),
      }),
    )
    .nullable(),
  flips: z.object({
    total: z.number(),
    notified: z.number(),
    seriesOnly: z.number(),
    analysed: z.number(),
    truncatedByMaxFlips: z.boolean(),
    items: z.array(OccupancyFlipSchema),
  }),
  /** The parked-object registry's past, from its durable event ledger; `complete: false` = the ledger cannot vouch for the window (not recorded, not "no events"), with the reasons. */
  registryEvents: z.object({
    read: z.boolean(),
    complete: z.boolean(),
    /** Why `complete` is false (restart or dropped appends in the window, trimmed rows, a later ledger start, a cut read, another node); empty when complete. */
    incompleteReasons: z.array(z.string()),
    count: z.number(),
  }),
  /** Server log excerpts are not served by this method: ask the hub_logs tool by deviceId and time. */
  logs: z.object({ notAvailable: z.string() }),
  notAvailable: z.array(z.string()),
})
export type OccupancyAuditResult = z.infer<typeof OccupancyAuditResultSchema>
