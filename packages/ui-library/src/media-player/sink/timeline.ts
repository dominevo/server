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
/** Before the pictures of another recorded position: the playhead stops there, and is sent over it. */
const HOLE_MS = 1_000
/** Of a picture that stands: long enough to be found, and nothing follows it. */
const STILL_MS = 100

/**
 * What a recorded picture is for. `burst`: only so that the ones after it can be decoded; it takes no
 * time, and nobody is meant to see it. `still`: to stand. `play`: its times are exact.
 */
export type RecordedRole = 'burst' | 'still' | 'play'

export interface PlacedPicture {
  /** Media time. */
  readonly startMs: number
  readonly durationMs: number
}

/**
 * One run of one stream: its pictures and its sound have one clock. Told apart by identity, so that no
 * two of them are ever taken for the same, whichever sink they are of.
 */
export interface PicturePart {
  readonly feed: number
}

export interface PictureOrigin {
  readonly part: PicturePart
  /** On the timeline of the stream. */
  readonly timeMs: number
  /** When the camera took it, epoch ms. `null`: not known. */
  readonly capturedAtMs: number | null
  /** Of a recording only. */
  readonly role?: RecordedRole
}

interface PlacedOrigin {
  readonly startMs: number
  readonly origin: PictureOrigin
}

export class SinkTimeline {
  private endMs = 0
  private feed: number | null = null
  private newestMs = 0
  private usualMs = FIRST_MS
  private origins: PlacedOrigin[] = []

  place(origin: PictureOrigin): PlacedPicture {
    const { timeMs } = origin
    const { feed } = origin.part
    const passed = this.feed === feed ? timeMs - this.newestMs : this.usualMs
    // A camera of two pictures a second has long intervals, not silences.
    const durationMs = lengthOf(origin.role, passed, Math.max(LONGEST_MS, 2 * this.usualMs))
    if (this.feed === feed) this.usualMs += (Math.min(passed, 2_000) - this.usualMs) / 8
    this.feed = feed
    this.newestMs = timeMs
    const startMs = this.endMs
    this.endMs += durationMs
    this.origins.push({ startMs, origin })
    if (this.origins.length > 2 * REMEMBERED) this.origins = this.origins.slice(-REMEMBERED)
    return { startMs, durationMs }
  }

  /** What follows does not follow what is here. */
  leavesHole(): void {
    this.endMs += HOLE_MS
    this.feed = null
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
    return this.placedAt(mediaSeconds)?.origin ?? null
  }

  /** The time of the stream at this media time, between two pictures as well. */
  timeAt(mediaSeconds: number): Pick<PictureOrigin, 'part' | 'timeMs'> | null {
    const placed = this.placedAt(mediaSeconds)
    if (placed === undefined) return null
    const { part, timeMs } = placed.origin
    return { part, timeMs: timeMs + Math.max(0, mediaSeconds * 1000 - placed.startMs) }
  }

  private placedAt(mediaSeconds: number): PlacedOrigin | undefined {
    // Some browsers report the time a hair early.
    const ms = mediaSeconds * 1000 + 1
    return this.origins.findLast(({ startMs }) => startMs <= ms)
  }
}

function lengthOf(role: RecordedRole | undefined, passedMs: number, longestMs: number): number {
  if (role === 'burst') return 1
  if (role === 'still') return STILL_MS
  // The hub begins another run for every hole in a recording.
  return Math.round(Math.max(1, role === 'play' ? passedMs : Math.min(passedMs, longestMs)))
}
