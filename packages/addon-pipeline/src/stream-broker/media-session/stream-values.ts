import type { SessionLog } from './line-budget.js'
import type { PictureClock } from './picture-clock.js'
import type { SessionClock } from './session-clock.js'
import { type RunAnchor, ValueClock } from './value-clock.js'
import type { TrackedFrameMoment, ValueFeed } from './value-feed.js'
import { ValueOffsets } from './value-offsets.js'

export interface StreamValuesContext {
  readonly stream: number
  readonly deviceId: number
  readonly clock: SessionClock
  readonly logger: SessionLog
  readonly feed: ValueFeed
  /** The clock of the pictures of this stream. */
  readonly pictures: PictureClock
}

/**
 * The values of the camera of one live stream, on the timeline of that stream (planning#1769).
 * For now it measures only: each tracked frame is placed, and how far it stands behind the pictures
 * is written to the log. Nothing is sent to the page.
 *
 * It watches from the first run to the end of the stream, so a camera nobody watches costs nothing.
 */
export class StreamValues {
  private readonly valueClock: ValueClock
  private readonly offsets: ValueOffsets
  private unwatch: (() => void) | null = null
  private closed = false

  constructor(private readonly context: StreamValuesContext) {
    this.valueClock = new ValueClock(context.pictures)
    this.offsets = new ValueOffsets(context)
  }

  /** A run begins, after the clock of the pictures was set for it. */
  begin(run: number, anchor: RunAnchor, newestTimeMs: number): void {
    if (this.closed) return
    this.valueClock.begin(anchor, newestTimeMs)
    this.offsets.begin(run)
    const { feed, deviceId } = this.context
    this.unwatch ??= feed.watchTrackedFrames(deviceId, (frame) => this.tracked(frame))
  }

  /** A picture of the stream, sent or not. */
  came(timeMs: number): void {
    this.valueClock.came(timeMs)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    this.unwatch?.()
    this.unwatch = null
    this.offsets.close()
  }

  private tracked({ capturedAt, runnerNodeId }: TrackedFrameMoment): void {
    const { clock } = this.context
    const place = this.valueClock.place(capturedAt, clock.now(), clock.wallNow())
    if (place !== null) this.offsets.note(place, runnerNodeId)
  }
}
