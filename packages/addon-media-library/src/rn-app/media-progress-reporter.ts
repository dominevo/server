/**
 * media-progress-reporter — decides WHEN the player's position is sent to the
 * hub. `tick` is called on every playback update and writes at most once per
 * interval; `flush` (pause, exit, end) always writes a position that moved.
 * It holds no timer: the player's own progress events are the clock.
 *
 * Every write says whether playback goes on after it. A flush says it stopped, and is sent even
 * when the position did not move if the last write said "playing": the hub must not go on calling
 * this device playing. Playback that goes on after a stop is told at the next move.
 *
 * Pure apart from the injected `write` and `now`.
 */
import { PROGRESS_MIN_MOVE_MS, shouldWriteProgress } from './media-progress.js'

export interface ProgressSample {
  readonly itemId: string
  readonly positionMs: number
  readonly durationMs: number
  /** Whether playback goes on after this write. */
  readonly playing: boolean
}

export interface ProgressReporter {
  /** `playing` is false for a progress event of a paused player (a seek). */
  readonly tick: (positionMs: number, durationMs: number, playing?: boolean) => void
  readonly flush: (positionMs: number, durationMs: number) => void
}

export interface ProgressReporterDeps {
  readonly itemId: string
  readonly write: (sample: ProgressSample) => void
  readonly now: () => number
}

export function createProgressReporter(deps: ProgressReporterDeps): ProgressReporter {
  let lastWriteAt: number | null = null
  let lastPositionMs = 0
  /** What the last write said; `null` before the first one. */
  let lastPlaying: boolean | null = null
  const send = (positionMs: number, durationMs: number, force: boolean, playing: boolean): void => {
    // Nothing is known until the file reported its length.
    if (durationMs <= 0) return
    const now = deps.now()
    const moved = Math.abs(positionMs - lastPositionMs) >= PROGRESS_MIN_MOVE_MS
    // the hub holds the opposite of what is true now: a stop is told at once, a restart once it moves
    const turned = lastPlaying !== null && lastPlaying !== playing && (!playing || moved)
    if (!turned && !shouldWriteProgress({ lastWriteAt, lastPositionMs, now, positionMs, force }))
      return
    lastWriteAt = now
    lastPositionMs = positionMs
    lastPlaying = playing
    deps.write({
      itemId: deps.itemId,
      positionMs: Math.round(positionMs),
      durationMs: Math.round(durationMs),
      playing,
    })
  }
  return {
    tick: (positionMs, durationMs, playing = true) => send(positionMs, durationMs, false, playing),
    flush: (positionMs, durationMs) => send(positionMs, durationMs, true, false),
  }
}
