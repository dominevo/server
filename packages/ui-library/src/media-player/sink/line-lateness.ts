/**
 * How late the line brings the pictures. One lost packet holds everything behind it, and then it all
 * comes at once: a bunch. The sound is in the same line, so a playhead that is closer to the newest
 * picture than a bunch is late runs out of both. Measured by when each picture arrives against its
 * own time, whatever the playhead does meanwhile.
 */
import type { PicturePart } from './timeline'

/** How long a bunch is remembered. */
export const LATE_WATCHED_MS = 30_000
/** Less is the wobble that the usual place of the playhead covers. */
export const BUNCH_FROM_MS = 150
/** One bunch is no habit of the line. */
const BUNCHES_MIN = 2
/** What must still be there when the latest bunch arrives: sound to play, and a picture. */
const SPARE_MS = 100
/** A bunch is over when its pictures are nearly those of now. */
const OVER_MS = 60
/** The clock of a camera is not that of the page: what "in time" is, is learned again and again. */
const BASE_EVERY_MS = 10_000
const BASES_KEPT = 3

interface Bunch {
  readonly at: number
  readonly lateMs: number
}

interface Base {
  readonly from: number
  readonly offset: number
}

/** What the line did since the view began. */
export interface LineTally {
  readonly lateBunches: number
  readonly longestLateMs: number
}

export class LineLateness {
  private part: PicturePart | null = null
  private bases: readonly Base[] = []
  private bunches: readonly Bunch[] = []
  private isInBunch = false
  private isHabit = false
  private counted: LineTally = { lateBunches: 0, longestLateMs: 0 }

  get tally(): LineTally {
    return this.counted
  }

  /**
   * A picture of now arrived. @param timeMs on the timeline of its stream.
   * @returns `true` once after each bunch, when all of it is here.
   */
  arrived(now: number, part: PicturePart, timeMs: number): boolean {
    if (part !== this.part) this.forget()
    this.part = part
    const lateMs = this.lateBy(now, now - timeMs)
    this.bunches = this.bunches.filter(({ at }) => now - at < LATE_WATCHED_MS)
    if (lateMs >= BUNCH_FROM_MS) {
      this.counts(now, lateMs)
      return false
    }
    const isOver = this.isInBunch && lateMs < OVER_MS
    if (isOver) this.isInBunch = false
    return isOver
  }

  /** The page was away, or another stream begins: what arrives next says nothing of the line. */
  forget(): void {
    this.bases = []
    this.isInBunch = false
  }

  /**
   * How far behind the newest picture the playhead has to be to play through what the line did
   * lately. `null`: the line is good. It begins with the second bunch, and ends when there was none
   * for as long as they are remembered.
   */
  neededMs(now: number): number | null {
    const seen = this.bunches.filter(({ at }) => now - at < LATE_WATCHED_MS)
    this.isHabit = seen.length >= BUNCHES_MIN || (this.isHabit && seen.length > 0)
    if (!this.isHabit) return null
    return Math.max(...seen.map(({ lateMs }) => lateMs)) + SPARE_MS
  }

  private counts(now: number, lateMs: number): void {
    const { lateBunches, longestLateMs } = this.counted
    const open = this.isInBunch ? this.bunches.at(-1) : undefined
    const others = open === undefined ? this.bunches : this.bunches.slice(0, -1)
    this.bunches = [...others, { at: now, lateMs: Math.max(lateMs, open?.lateMs ?? 0) }]
    this.counted = {
      lateBunches: lateBunches + (open === undefined ? 1 : 0),
      longestLateMs: Math.max(longestLateMs, Math.round(lateMs)),
    }
    this.isInBunch = true
  }

  /** Against the picture that took the shortest way of those seen lately. */
  private lateBy(now: number, offset: number): number {
    const last = this.bases.at(-1)
    if (last === undefined || now - last.from >= BASE_EVERY_MS) {
      this.bases = [...this.bases.slice(1 - BASES_KEPT), { from: now, offset }]
    } else if (offset < last.offset) {
      this.bases = [...this.bases.slice(0, -1), { ...last, offset }]
    }
    return offset - Math.min(...this.bases.map((base) => base.offset))
  }
}
