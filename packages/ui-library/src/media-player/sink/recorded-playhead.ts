/**
 * Where the playhead belongs in a recording: at the picture that was asked for, and from there on at
 * the pace of the hub. There is no "now" to keep up with, so nothing is ever left out and the speed of
 * the element stays 1: the times on the wire are those of the screen already. Seconds, as the video
 * element counts.
 */
import type { PlayRange } from './steering'

/** So much is collected before it plays, or the first wobble of the network would stop it. */
export const FILL_S = 0.25
/** What is here plays then, however little it is. */
export const FILL_MAX_MS = 1_000
/** Less than this is no picture any more. */
const DRY_S = 0.02
/** What is left had this much longer than it takes: the element does not play it any more. */
const STUCK_MS = 100
/** Before a range counts as reached: browsers round. */
const EDGE_S = 0.001

/** `now`: a person waits for it. `after`: what is here plays to its end first. */
export type Joins = 'now' | 'after'

export interface PictureTarget {
  /** Media time, inside the picture. */
  readonly atS: number
  readonly joins: Joins
}

export interface PlayheadInput {
  readonly at: number
  readonly ranges: readonly PlayRange[]
  /** The element is on its way to where it was sent. */
  readonly isSeeking: boolean
  readonly now: number
}

export interface PlayheadStep {
  readonly seekTo: number | null
  /** `null`: as it is. */
  readonly runs: boolean | null
  /** Nothing else tells when to look again. */
  readonly againInMs: number | null
}

const AS_IT_IS: PlayheadStep = { seekTo: null, runs: null, againInMs: null }
const holds = ({ start, end }: PlayRange, at: number): boolean => start - EDGE_S <= at && at < end

export class RecordedPlayhead {
  /** The newest last. */
  private targets: readonly PictureTarget[] = []
  private isPlaying = false
  /** It is at a recorded picture, and not at what was shown before. */
  private hasEntered = false
  /** Since when it collects. `null`: it plays. */
  private fillsSince: number | null = null
  /** The place it was last seen at before a part that joins it, and since when. */
  private leaves: { readonly at: number; readonly since: number } | null = null
  /** Nothing follows what is here. */
  private isWhole = false

  plays(isPlaying: boolean): void {
    this.isPlaying = isPlaying
  }

  /** The pictures of another position or speed follow. */
  begins(): void {
    this.isWhole = false
  }

  ends(): void {
    this.isWhole = true
  }

  goesTo(target: PictureTarget): void {
    this.targets = [...this.targets, target]
  }

  /** It should move, so a picture that stands is wrong. */
  get shouldMove(): boolean {
    return this.hasEntered && this.isPlaying && this.targets.length === 0 && !this.isWhole
  }

  get isAtRecording(): boolean {
    return this.hasEntered
  }

  step({ at, ranges, isSeeking, now }: PlayheadInput): PlayheadStep {
    // One at a time: a finger that never rests would else never see a picture.
    if (isSeeking) return AS_IT_IS
    const leftS = Math.max(0, (ranges.find((range) => holds(range, at))?.end ?? at) - at)
    const ready = this.targets.findLast(({ atS }) => ranges.some((range) => holds(range, atS)))
    if (ready !== undefined) {
      if (ready.joins === 'after' && this.isStillPlaying(at, leftS, now)) {
        // What follows is here already: nothing more is collected for this part.
        this.fillsSince = null
        return { seekTo: null, runs: true, againInMs: Math.ceil((leftS - DRY_S) * 1000) }
      }
      this.targets = this.targets.slice(this.targets.indexOf(ready) + 1)
      this.leaves = null
      this.hasEntered = true
      this.fillsSince = now
      return { seekTo: ready.atS, runs: false, againInMs: null }
    }
    // What was shown before goes on until then.
    if (!this.hasEntered) return AS_IT_IS
    this.fills(leftS, now)
    return { seekTo: null, runs: this.isMoving, againInMs: null }
  }

  /** What is here, before the part that follows it. A browser may stop within the last picture. */
  private isStillPlaying(at: number, leftS: number, now: number): boolean {
    if (!this.hasEntered || !this.isPlaying || leftS <= DRY_S) return false
    if (this.leaves?.at !== at) this.leaves = { at, since: now }
    return now - this.leaves.since < leftS * 1000 + STUCK_MS
  }

  private get isMoving(): boolean {
    return this.hasEntered && this.isPlaying && this.fillsSince === null
  }

  private fills(leftS: number, now: number): void {
    if (!this.isPlaying) return
    if (this.fillsSince === null) {
      if (leftS <= DRY_S && !this.isWhole) this.fillsSince = now
      return
    }
    const isLong = leftS > DRY_S && now - this.fillsSince >= FILL_MAX_MS
    if (leftS >= FILL_S || this.isWhole || isLong) this.fillsSince = null
  }
}
