import { z } from 'zod'

/**
 * One audio fire of a camera: the instant an automation `audio` trigger judges.
 *
 * Two producers, one event (`EventCategory.PipelineAnalyticsAudioHeard`):
 * - `classified`: an audio event was PERSISTED (one per episode, or per
 *   heartbeat with episodes off). It carries the macro label and its score.
 *   `dbfs` is null when the frame carried no level measurement: unmeasured is
 *   never a number a loudness threshold could match.
 * - `level`: the level detector saw a genuine PEAK. Every measured frame is
 *   judged, whichever route its classification took; only a frame that just
 *   announced itself as `classified` is not announced a second time. Inside
 *   the detector's cooldown a further peak is reported only when it is louder
 *   than the last reported one by the camera's level deviation. No row is
 *   written for it (level rows are history), so it has no label and no score;
 *   the level is what it is about.
 *
 * Telemetry (D8): a dropped fire misses a run and corrupts nothing.
 */
const ClassifiedAudioHeardSchema = z.object({
  deviceId: z.number(),
  timestamp: z.number(),
  origin: z.literal('classified'),
  className: z.string(),
  score: z.number(),
  dbfs: z.number().nullable(),
})

const LevelAudioHeardSchema = z.object({
  deviceId: z.number(),
  timestamp: z.number(),
  origin: z.literal('level'),
  className: z.null(),
  score: z.null(),
  dbfs: z.number(),
})

export const AudioHeardSchema = z.discriminatedUnion('origin', [
  ClassifiedAudioHeardSchema,
  LevelAudioHeardSchema,
])
export type AudioHeard = z.infer<typeof AudioHeardSchema>
export type AudioHeardOrigin = AudioHeard['origin']
