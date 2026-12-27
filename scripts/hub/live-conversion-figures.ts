/** The arithmetic of `live-conversion-times.ts`. */
import { z } from 'zod'

export interface Spread {
  readonly count: number
  readonly medianMs: number
  readonly worstMs: number
}

/** `null` for no value at all: it is not "zero milliseconds". */
export function spread(values: readonly number[]): Spread | null {
  const sorted = [...values].sort((a, b) => a - b)
  const worst = sorted.at(-1)
  if (worst === undefined) return null
  const middle = sorted.length / 2
  const low = sorted[Math.ceil(middle) - 1] ?? worst
  const high = sorted[Math.floor(middle)] ?? worst
  return {
    count: sorted.length,
    medianMs: Math.round((low + high) / 2),
    worstMs: Math.round(worst),
  }
}

/** What the runner of a node says of each camera; the counters run from when it took the camera. */
export const DetectionSchema = z.array(
  z.object({
    deviceId: z.number(),
    inference: z
      .object({
        answered: z.number(),
        answeredMs: z.number(),
        unanswered: z.number(),
        shed: z.number(),
        superseded: z.number(),
      })
      .optional(),
  }),
)
export type Detection = z.infer<typeof DetectionSchema>

export interface DetectionStretch {
  readonly answered: number
  /** `null`: nothing was answered. */
  readonly meanMs: number | null
  /** The part of the frames that got no detection. */
  readonly lost: number | null
}

/** A camera whose counters began again in between is left out. */
export function detectionBetween(from: Detection, to: Detection): DetectionStretch {
  const before = new Map(from.map(({ deviceId, inference }) => [deviceId, inference]))
  let answered = 0
  let answeredMs = 0
  let all = 0
  for (const { deviceId, inference } of to) {
    const old = before.get(deviceId)
    if (inference === undefined || old === undefined || inference.answered < old.answered) continue
    const more = inference.answered - old.answered
    answered += more
    answeredMs += inference.answeredMs - old.answeredMs
    all += more + inference.unanswered - old.unanswered
    all += inference.shed - old.shed + inference.superseded - old.superseded
  }
  const share = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null)
  const kept = share(answered, all)
  return { answered, meanMs: share(answeredMs, answered), lost: kept === null ? null : 1 - kept }
}
