/**
 * media-progress-reporter — decides WHEN the player's position is sent to the
 * hub. `tick` is called on every playback update and writes at most once per
 * interval; `flush` (pause, exit, end) always writes a position that moved.
 * It holds no timer: the player's own progress events are the clock.
 *
 * Pure apart from the injected `write` and `now`.
 */
import { shouldWriteProgress } from './media-progress.js'

export interface ProgressSample {
  readonly itemId: string
  readonly positionMs: number
  readonly durationMs: number
}

export interface ProgressReporter {
  readonly tick: (positionMs: number, durationMs: number) => void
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
  const send = (positionMs: number, durationMs: number, force: boolean): void => {
    // Nothing is known until the file reported its length.
    if (durationMs <= 0) return
    const now = deps.now()
    if (!shouldWriteProgress({ lastWriteAt, lastPositionMs, now, positionMs, force })) return
    lastWriteAt = now
    lastPositionMs = positionMs
    deps.write({
      itemId: deps.itemId,
      positionMs: Math.round(positionMs),
      durationMs: Math.round(durationMs),
    })
  }
  return {
    tick: (positionMs, durationMs) => send(positionMs, durationMs, false),
    flush: (positionMs, durationMs) => send(positionMs, durationMs, true),
  }
}
