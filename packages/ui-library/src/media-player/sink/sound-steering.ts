/**
 * Keeps the sound at the picture that is on the screen. The picture leads and is never touched for
 * it: a little off is made good on the way, more by starting again at the picture.
 */
import type { MediaSourceChoice } from './media-source'

/**
 * How a little is made good. `speed`: of the element. `frames`: one is left out or played twice.
 * Measured on WebKit, which has the managed source: each change of speed silences it for 200 to
 * 500 ms, and holds up the drawing of the picture as well.
 */
export type SoundMeans = 'speed' | 'frames'

export const meansOf = ({ api }: MediaSourceChoice): SoundMeans =>
  api === 'managed' ? 'frames' : 'speed'

/** From here on something is done, until it is nearly right. */
const CORRECT_FROM_MS = 45
const CORRECT_UNTIL_MS = 15
/** What a person notices begins at about 150 ms. */
export const RESTART_FROM_MS = 130
/** A start takes a moment, and is judged after it. */
export const START_SETTLES_MS = 800
const SPEED_STEP = 0.06

export interface SoundSteeringInput {
  /** Positive: the sound is ahead of where it belongs. */
  readonly offMs: number
  readonly sinceStartMs: number
  /** The speed of the picture, which catches up now and then. */
  readonly pictureRate: number
  readonly isCorrecting: boolean
  readonly means: SoundMeans
}

export interface SoundSteering {
  readonly restarts: boolean
  readonly rate: number
  readonly isCorrecting: boolean
}

export function steerSound(input: SoundSteeringInput): SoundSteering {
  const { offMs, sinceStartMs, pictureRate, isCorrecting, means } = input
  const off = Math.abs(offMs)
  const restarts = off > RESTART_FROM_MS && sinceStartMs >= START_SETTLES_MS
  if (means === 'frames') return { restarts, rate: 1, isCorrecting: false }
  const isRight = off <= (isCorrecting ? CORRECT_UNTIL_MS : CORRECT_FROM_MS)
  if (restarts || isRight) return { restarts, rate: pictureRate, isCorrecting: false }
  const step = offMs > 0 ? -SPEED_STEP : SPEED_STEP
  return { restarts, rate: pictureRate + step, isCorrecting: true }
}

/** What becomes of the next frame. */
export type FrameFate = 'plays' | 'left-out' | 'twice'

/** Decides it for each frame, from what the sound will be off by when that frame is heard. */
export class FrameFixer {
  private offMs = 0

  /** Positive: ahead of the picture. `null`: it cannot be told now. */
  sees(offMs: number | null): void {
    this.offMs = offMs ?? 0
  }

  fateOf(frameMs: number): FrameFate {
    // Not for less than most of a frame, or the next one would have to undo it.
    const from = Math.max(CORRECT_FROM_MS, frameMs * 0.75)
    if (this.offMs < -from) {
      this.offMs += frameMs
      return 'left-out'
    }
    if (this.offMs <= from) return 'plays'
    this.offMs -= frameMs
    return 'twice'
  }
}

/** Sound that is used the moment it arrives stutters. */
const NEEDED_MS = 80
/** What the sound may stay behind the picture for that, with room for an error on top. */
export const BEHIND_MAX_MS = 100
const WATCHED_MS = 3_000
/** Not worth a correction. */
const WOBBLE_MS = 30
/** The source stopped: that is no lateness. */
const STOPPED_MS = 1_000

/** How far behind the picture the sound is played, because it arrives later than the pictures do. */
export class SoundDelay {
  private seen: readonly { readonly at: number; readonly leftMs: number }[] = []
  private behind = 0

  get behindMs(): number {
    return this.behind
  }

  /** @param leftMs sound that is here beyond the picture on the screen. */
  note(at: number, leftMs: number): void {
    if (leftMs < -STOPPED_MS) return
    this.seen = [...this.seen.filter((one) => at - one.at < WATCHED_MS), { at, leftMs }]
    const least = Math.min(...this.seen.map((one) => one.leftMs))
    const wanted = Math.min(BEHIND_MAX_MS, Math.max(0, NEEDED_MS - least))
    if (wanted > this.behind || wanted < this.behind - WOBBLE_MS) this.behind = wanted
  }

  /** Another part of the stream has its own. */
  reset(): void {
    this.seen = []
    this.behind = 0
  }
}
