import type { PictureClock } from './picture-clock.js'

/** A run as the page was told of it. */
export interface RunAnchor {
  /** Wall clock of this node at the picture placed at `ptsBase`. */
  readonly atMs: number
  readonly ptsBase: number
}

/** How a value got its time. */
export type ValuePlacedBy =
  /** By the moment its own picture was decoded. */
  | 'capture'
  /** Its own moment lies after the newest picture: it is held to that one. */
  | 'held'
  /** Its own moment lies before the run: it is placed at the start of the run. */
  | 'run-start'
  /** It says no moment: it gets the time of the newest picture. */
  | 'unstamped'

/** Where a value stands on the timeline of the stream it is shown with. */
export interface ValuePlace {
  readonly timeMs: number
  readonly by: ValuePlacedBy
  /**
   * How far its own picture is behind the newest one of the stream, before it was held to anything.
   * Negative: ahead of it. `null`: it says no moment, so this is not known.
   */
  readonly behindMs: number | null
  /**
   * Its time by the clock that follows the camera, minus its time by the start of the run alone
   * (`ptsBase + capturedAt - atMs`). `null` like `behindMs`.
   */
  readonly sinceRunMs: number | null
}

/**
 * Which time of a stream a value belongs to (planning#1769). A value is computed on a picture that
 * was decoded on some node, and says the wall clock of that node at that picture; the stream counts
 * in the time of the camera, which a {@link PictureClock} ties to the clock of this node.
 *
 * What it cannot know: how long the decoder took, how far the clock of the other node is off, and
 * how much later the camera sends the stream that was analysed than the one that is watched.
 */
export class ValueClock {
  private anchor: RunAnchor | null = null
  private newestMs = 0

  constructor(private readonly pictures: PictureClock) {}

  /** A run begins. @param newestTimeMs of the newest picture it starts with. */
  begin(anchor: RunAnchor, newestTimeMs: number): void {
    this.anchor = anchor
    this.newestMs = newestTimeMs
  }

  /** A picture of the stream, sent or not. */
  came(timeMs: number): void {
    this.newestMs = Math.max(this.newestMs, timeMs)
  }

  /**
   * @param capturedAt wall clock of the node that decoded the picture; absent when it gave none.
   * @param now the monotonic clock of this node, and `wallNow` its wall clock, at one moment.
   * @returns `null` before the first run: there is no timeline to stand on.
   */
  place(capturedAt: number | undefined, now: number, wallNow: number): ValuePlace | null {
    const { anchor, newestMs } = this
    if (anchor === null) return null
    if (capturedAt === undefined || !Number.isFinite(capturedAt)) {
      return { timeMs: newestMs, by: 'unstamped', behindMs: null, sinceRunMs: null }
    }
    const ownMs = Math.round(this.pictures.timeOf(now - (wallNow - capturedAt)))
    const behindMs = newestMs - ownMs
    const sinceRunMs = ownMs - Math.round(anchor.ptsBase + capturedAt - anchor.atMs)
    if (ownMs > newestMs) return { timeMs: newestMs, by: 'held', behindMs, sinceRunMs }
    if (ownMs < anchor.ptsBase) {
      return { timeMs: anchor.ptsBase, by: 'run-start', behindMs, sinceRunMs }
    }
    return { timeMs: ownMs, by: 'capture', behindMs, sinceRunMs }
  }
}
