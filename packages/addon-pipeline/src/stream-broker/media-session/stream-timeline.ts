import { PICTURE_COUNTS_AT_MOST_MS } from './limits.js'

/** Where a picture stands on the timeline of its stream. */
export interface PlacedPicture {
  /** From 0, never backwards, across every run of the stream. */
  readonly timeMs: number
  /** Since the picture before it in the SOURCE, sent or not: the hole of a drop is in no picture. */
  readonly durationMs: number
}

/** A step of the camera's clock, not time that passed: a source silent for 8 s begins a new run. */
const CLOCK_STEP_MS = 10_000
const FIRST_STEP_MS = 40

/** The time of a stream only grows; the camera's clock may step back, and restarts with every run. */
export class StreamTimeline {
  private lastTimeMs: number | null = null
  private lastMediaMs: number | null = null
  private usualStepMs = FIRST_STEP_MS

  /** The next picture comes from another clock. @returns the time it will be placed at. */
  beginRun(): number {
    this.lastMediaMs = null
    return this.lastTimeMs === null ? 0 : Math.round(this.lastTimeMs + this.usualStepMs)
  }

  /** A picture that was placed by its own moment, and not here: the next run begins after it. */
  reached(timeMs: number): void {
    this.lastTimeMs = timeMs
    this.lastMediaMs = null
  }

  /** @param mediaMs on the clock of this run. */
  place(mediaMs: number): PlacedPicture {
    if (this.lastTimeMs === null || this.lastMediaMs === null) {
      this.lastTimeMs = this.beginRun()
      this.lastMediaMs = mediaMs
      return { timeMs: this.lastTimeMs, durationMs: 0 }
    }
    const passed = mediaMs - this.lastMediaMs
    const stepped = passed < 0 || passed > CLOCK_STEP_MS
    const step = stepped ? this.usualStepMs : passed
    if (!stepped) this.usualStepMs = step
    this.lastMediaMs = mediaMs
    this.lastTimeMs += step
    return {
      timeMs: Math.round(this.lastTimeMs),
      durationMs: Math.min(step, PICTURE_COUNTS_AT_MOST_MS),
    }
  }
}
