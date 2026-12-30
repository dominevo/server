/**
 * Where the playhead of a live picture belongs: close behind the newest picture, without a jump for
 * every wobble of the network. Seconds, as the video element counts.
 */
export const LIVE_TARGET_S = 0.25
/** What the lag may be over the target before anything is done. */
const TOLERANCE_S = 0.2
/** Over this a jump is less of a disturbance than minutes of catching up. */
export const JUMP_LAG_S = 1.5
export const CATCH_UP_RATE = 1.08
/** What stays behind the playhead: enough for a browser that decodes a little late. */
export const KEEP_BEHIND_S = 10
export const TRIM_OVER_S = 20

export interface PlayRange {
  readonly start: number
  readonly end: number
}

export interface SteeringInput {
  readonly at: number
  readonly ranges: readonly PlayRange[]
  /**
   * `opening`: the first picture is not on the screen yet. `catching-up`: it is, and the pictures up
   * to now are arriving. `caught-up`: they are all here, for the first time. `live`: from then on.
   */
  readonly phase: 'opening' | 'catching-up' | 'caught-up' | 'live'
  /** From here on the pictures of another stream, to be shown as soon as they can be. */
  readonly takeoverAt: number | null
  /** Where the playhead belongs, behind the newest picture. */
  readonly targetS: number
}

export interface Steering {
  readonly seekTo: number | null
  readonly rate: number
  /** Everything before this moment can go. */
  readonly trimBefore: number | null
}

const stay = (seekTo: number | null, rate = 1): Steering => ({ seekTo, rate, trimBefore: null })

export function steer({ at, ranges, phase, takeoverAt, targetS }: SteeringInput): Steering {
  const first = ranges[0]
  const last = ranges.at(-1)
  if (first === undefined || last === undefined) return stay(null)
  const edge = Math.max(last.start, last.end - targetS)
  if (takeoverAt !== null) return stay(at < takeoverAt ? Math.max(edge, takeoverAt) : null)
  // The first picture is what the viewer waits for: nothing is skipped before it is drawn.
  if (phase === 'opening') return stay(at < first.start ? first.start : null)
  if (phase === 'catching-up') return stay(null)
  const lag = last.end - at
  // Also when the browser threw away what was being watched.
  const tooFar = phase === 'caught-up' ? targetS + TOLERANCE_S : JUMP_LAG_S
  if (lag > tooFar || at < last.start) return stay(edge)
  const trimBefore = at - first.start > TRIM_OVER_S ? at - KEEP_BEHIND_S : null
  return { seekTo: null, rate: lag > targetS + TOLERANCE_S ? CATCH_UP_RATE : 1, trimBefore }
}
