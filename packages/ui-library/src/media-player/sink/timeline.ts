/**
 * Where a picture goes in the media source. The pictures follow each other without a hole, whatever
 * the camera or the network left out: a hole would stop the playhead, and a decoder throws away
 * what follows one until the next keyframe.
 *
 * A picture must be handed over at once, when nobody knows yet how long it is shown. It gets the
 * time that passed since the one before it, so the end of the media always is the moment of the
 * newest picture, one interval on: nothing drifts.
 */
const FIRST_MS = 50
/** A longer silence is not made up for: the last picture stays on the screen meanwhile. */
const LONGEST_MS = 200
const REMEMBERED = 1_500

export interface PlacedPicture {
  /** Media time. */
  readonly startMs: number
  readonly durationMs: number
}

export interface PictureOrigin {
  /** Which stream it is of. */
  readonly feed: number
  /** When the camera took it, epoch ms. `null`: not known. */
  readonly capturedAtMs: number | null
}

export class SinkTimeline {
  private endMs = 0
  private feed: number | null = null
  private newestMs = 0
  private usualMs = FIRST_MS
  private origins: { readonly startMs: number; readonly origin: PictureOrigin }[] = []

  place(timeMs: number, origin: PictureOrigin): PlacedPicture {
    const passed = this.feed === origin.feed ? timeMs - this.newestMs : this.usualMs
    // A camera of two pictures a second has long intervals, not silences.
    const durationMs = Math.round(
      Math.max(1, Math.min(passed, Math.max(LONGEST_MS, 2 * this.usualMs))),
    )
    if (this.feed === origin.feed) this.usualMs += (Math.min(passed, 2_000) - this.usualMs) / 8
    this.feed = origin.feed
    this.newestMs = timeMs
    const startMs = this.endMs
    this.endMs += durationMs
    this.origins.push({ startMs, origin })
    if (this.origins.length > 2 * REMEMBERED) this.origins = this.origins.slice(-REMEMBERED)
    return { startMs, durationMs }
  }

  /** The media time at which the next picture goes. */
  get nextMs(): number {
    return this.endMs
  }

  /** The usual time between two pictures. */
  get intervalMs(): number {
    return this.usualMs
  }

  /** The picture that is shown at this media time. */
  originAt(mediaSeconds: number): PictureOrigin | null {
    // Some browsers report the time a hair early.
    const ms = mediaSeconds * 1000 + 1
    return this.origins.findLast(({ startMs }) => startMs <= ms)?.origin ?? null
  }
}
