/**
 * `pipelineAnalytics.getTrackReport`: ONE track with its media audit — best shot, keyframes,
 * every missing media kind with the reason the track recorded for it (D400), and the media-contract
 * findings — plus links to the admin UI and the viewer.
 *
 * A part the hub could not read is `null` and named in `unavailable` with its reason: unknown is
 * never "no media" or "no findings" (D393). The findings are cut at {@link TRACK_REPORT_FINDING_LIMIT}
 * and `findingsTruncated` says how many were left out.
 */
import { z } from 'zod'
import { TRACK_FINDING_CODES } from '../capabilities/schemas/track-finding-codes.js'

export const TRACK_REPORT_FINDING_LIMIT = 15

export const TrackReportInputSchema = z.object({
  deviceId: z.number().int(),
  trackId: z.string().min(1).max(200),
})
export type TrackReportInput = z.infer<typeof TrackReportInputSchema>

export const OpsLinksSchema = z.object({
  admin: z.string().nullable(),
  viewer: z.string().nullable(),
})

export const TrackReportMissingKindSchema = z.object({
  kind: z.string(),
  /** The reason the track recorded, or the cascade this kind belongs to. */
  reason: z.string(),
})

export const TrackReportMediaSchema = z.object({
  /** Media rows per kind. */
  kinds: z.record(z.string(), z.number()),
  bestShot: z.object({
    eventId: z.string().nullable(),
    thumbnailAt: z.number().nullable(),
    keyFrameAt: z.number().nullable(),
  }),
  keyFrames: z.object({ keyFrame: z.boolean(), keyFrameSmall: z.boolean() }),
  /** Empty for an active track (its media is still being written). */
  missing: z.array(TrackReportMissingKindSchema),
  /** `null` when the audit could not run: unknown, not "no findings". */
  findings: z.array(z.object({ code: z.enum(TRACK_FINDING_CODES), detail: z.string() })).nullable(),
  findingsTruncated: z.number().int().nonnegative(),
})
export type TrackReportMedia = z.infer<typeof TrackReportMediaSchema>

export const TrackReportResultSchema = z.object({
  deviceId: z.number(),
  trackId: z.string(),
  /** `false` only when the hub ANSWERED "no such track"; an unanswered read is `null`. */
  found: z.boolean().nullable(),
  track: z
    .object({
      className: z.string(),
      state: z.string().nullable(),
      active: z.boolean().nullable(),
      firstSeen: z.number(),
      lastSeen: z.number(),
      durationMs: z.number(),
      hasFace: z.boolean().nullable(),
      importance: z.number().nullable(),
    })
    .nullable(),
  links: OpsLinksSchema.nullable(),
  /** `null` when the media index could not be read: unknown, not "no media". */
  media: TrackReportMediaSchema.nullable(),
  /** Why the links are null, when they are. */
  linksUnavailable: z.string().nullable(),
  /** Parts of the answer the hub did not give, with its reason. */
  unavailable: z.record(z.string(), z.string()),
})
export type TrackReportResult = z.infer<typeof TrackReportResultSchema>
