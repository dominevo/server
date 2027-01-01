/**
 * Keeps the sound at the picture that is on the screen. The picture leads and never waits for it: a
 * little off is made good on the way, more by starting again at the picture. Sound that always comes
 * late may only wish for a picture that is shown a little later.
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
/** With sound at hand an element that is silent for so long does not start at all. */
export const START_MAX_MS = 3_000
const SPEED_STEP = 0.06

export interface SoundSteeringInput {
  /** Positive: the sound is ahead of where it belongs. */
  readonly offMs: number
  readonly sinceStartMs: number
  /** The speed of the picture, which catches up now and then. */
  readonly pictureRate: number
  readonly isCorrecting: boolean
  readonly means: SoundMeans
  /** So late another start would be as well. */
  readonly startIsLateMs: number
}

export interface SoundSteering {
  readonly restarts: boolean
  readonly rate: number
  readonly isCorrecting: boolean
}

export function steerSound(input: SoundSteeringInput): SoundSteering {
  const { offMs, sinceStartMs, pictureRate, isCorrecting, means, startIsLateMs } = input
  const off = Math.abs(offMs)
  const isFar = offMs > RESTART_FROM_MS || offMs < -RESTART_FROM_MS - startIsLateMs
  const restarts = isFar && sinceStartMs >= START_SETTLES_MS
  if (means === 'frames') return { restarts, rate: 1, isCorrecting: false }
  const isRight = off <= (isCorrecting ? CORRECT_UNTIL_MS : CORRECT_FROM_MS)
  if (restarts || isRight) return { restarts, rate: pictureRate, isCorrecting: false }
  const step = offMs > 0 ? -SPEED_STEP : SPEED_STEP
  return { restarts, rate: pictureRate + step, isCorrecting: true }
}

/** What a start costs is learned, up to here. */
const LEAD_MAX_MS = 1_000

/** How long an element takes to be heard: it is given the sound of the picture there will be by then. */
export class StartLead {
  private learnedMs = 0
  private usedMs = 0
  private isMeasured = true

  /** So late a start is, for want of sound that is here already. */
  lateMs(leftMs: number): number {
    return this.learnedMs - this.within(leftMs)
  }

  /** @param leftMs sound that is here: nothing starts with what is not. */
  forStart(leftMs: number): number {
    this.usedMs = this.within(leftMs)
    this.isMeasured = false
    return this.usedMs
  }

  /** The first sound of a start came out. @param offMs positive: ahead of the picture. */
  began(offMs: number): void {
    if (this.isMeasured) return
    this.isMeasured = true
    this.learnedMs = Math.min(LEAD_MAX_MS, Math.max(0, this.usedMs - offMs))
  }

  private within(leftMs: number): number {
    return Math.max(0, Math.min(this.learnedMs, leftMs))
  }
}

const RESTARTS_MAX = 4
const RESTARTS_WITHIN_MS = 10_000

/** Sound that starts again and again is mostly silence: better to say so and to try later. */
export class RestartLimit {
  private restarts: readonly number[] = []

  /** @returns `false`: there were too many. */
  allows(at: number): boolean {
    this.restarts = [...this.restarts.filter((one) => at - one < RESTARTS_WITHIN_MS), at]
    return this.restarts.length <= RESTARTS_MAX
  }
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

/**
 * Sound that has to be here beyond what is heard. Measured on Chrome, which has the plain source: an
 * element that runs out of sound waits for about 200 ms of it. WebKit, with the managed one, never
 * waits: with less than about 200 ms it plays short silences, several a second, while its playhead
 * goes on. Nothing in the page can see them.
 */
const NEEDED_MS: Readonly<Record<SoundMeans, number>> = { frames: 250, speed: 140 }
/** What the sound may stay behind the picture for that, with room for an error on top. */
export const BEHIND_MAX_MS = 100
const WATCHED_MS = 3_000
/** How late sound is shows after some frames of it. */
const WISH_AFTER_MS = 500
const WISH_FROM_MS = 15
/** Not worth a correction. */
const WOBBLE_MS = 30
/** The source stopped: that is no lateness. */
const STOPPED_MS = 1_000

/** How far behind the picture the sound is played, because it arrives later than the pictures do. */
export class SoundDelay {
  private seen: readonly { readonly at: number; readonly leftMs: number }[] = []
  private behind = 0
  private since: number | null = null

  constructor(private readonly means: SoundMeans) {}

  get behindMs(): number {
    return this.behind
  }

  /** @param leftMs sound that is here beyond the picture on the screen. */
  note(at: number, leftMs: number): void {
    if (leftMs < -STOPPED_MS) return
    this.seen = [...this.seen.filter((one) => at - one.at < WATCHED_MS), { at, leftMs }]
    this.since ??= at
    const wanted = Math.min(BEHIND_MAX_MS, Math.max(0, this.missingMs))
    if (wanted > this.behind || wanted < this.behind - WOBBLE_MS) this.behind = wanted
  }

  /** The picture was held back by so much: there is more of what was seen before. */
  gained(ms: number): void {
    this.seen = this.seen.map(({ at, leftMs }) => ({ at, leftMs: leftMs + ms }))
  }

  /** So much later the picture should be shown. `null`: not known yet, or not worth it. */
  wishMs(now: number): number | null {
    if (this.since === null || now - this.since < WISH_AFTER_MS) return null
    // One hole is no lateness: a third of what was seen has to miss as much.
    const left = this.seen.map((one) => one.leftMs).sort((a, b) => a - b)
    const missing = NEEDED_MS[this.means] - (left[Math.floor(left.length / 3)] ?? 0)
    return missing > WISH_FROM_MS ? missing : null
  }

  private get missingMs(): number {
    return NEEDED_MS[this.means] - Math.min(...this.seen.map((one) => one.leftMs))
  }

  /** Another part of the stream has its own. */
  reset(): void {
    this.since = null
    this.seen = []
    this.behind = 0
  }
}
