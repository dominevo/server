/**
 * use-player-progress — where the picture is, and what is written of it.
 *
 * `arrived` says that the picture of the present source went on from its start. Until then the position
 * is only where the picture was asked to be: Retry, a TV and the bar go by it, but nobody watched it, so
 * nothing is written of it on any path (a pause, the way out, the background, the end, a failure). The
 * saved position then stays what it was.
 */
import { useCallback, useMemo, useRef, useState, type RefObject } from 'react'
import { createProgressReporter } from './media-progress-reporter.js'
import type { useMediaProgressWriter } from './use-media.js'

export interface PicturePlace {
  readonly positionMs: number
  readonly durationMs: number
  readonly arrived: boolean
}

export interface PlayerProgress {
  readonly positionMs: number
  /** 0 until the file said its length. */
  readonly durationMs: number
  /** The same, for a callback that must not wait for a render. */
  readonly latest: Readonly<RefObject<PicturePlace>>
  readonly loaded: (durationMs: number) => void
  /** The picture was asked to be here. */
  readonly placeAt: (ms: number) => void
  /** The picture is here; `playing` is false for a paused player (a seek). */
  readonly reached: (ms: number, playing: boolean) => void
  /** Another source comes: the place this one got to is written before the next one starts from it. */
  readonly newSource: () => void
  /** Writes where the picture is, and that it stopped. */
  readonly flush: () => void
  /** Writes that the title was seen to its end. */
  readonly finished: () => void
}

export function usePlayerProgress(
  itemId: string,
  writer: ReturnType<typeof useMediaProgressWriter>,
): PlayerProgress {
  const [positionMs, setPositionMs] = useState(0)
  const [durationMs, setDurationMs] = useState(0)
  const latest = useRef<PicturePlace>({
    positionMs: 0,
    durationMs: 0,
    arrived: false,
  })
  const reporter = useMemo(
    () =>
      createProgressReporter({
        itemId,
        now: Date.now,
        write: (sample) => {
          void writer.write(sample)
        },
      }),
    [itemId, writer],
  )
  const loaded = useCallback((length: number): void => {
    latest.current = { ...latest.current, durationMs: length }
    setDurationMs(length)
  }, [])
  const placeAt = useCallback((ms: number): void => {
    latest.current = { ...latest.current, positionMs: ms }
    setPositionMs(ms)
  }, [])
  const reached = useCallback(
    (ms: number, playing: boolean): void => {
      latest.current = { ...latest.current, positionMs: ms, arrived: true }
      setPositionMs(ms)
      reporter.tick(ms, latest.current.durationMs, playing)
    },
    [reporter],
  )
  const flush = useCallback((): void => {
    const at = latest.current
    if (at.arrived) reporter.flush(at.positionMs, at.durationMs)
  }, [reporter])
  const newSource = useCallback((): void => {
    flush()
    latest.current = { ...latest.current, arrived: false }
  }, [flush])
  const finished = useCallback((): void => {
    reporter.flush(latest.current.durationMs, latest.current.durationMs)
    void writer.markWatched(itemId, true)
  }, [itemId, reporter, writer])
  return {
    positionMs,
    durationMs,
    latest,
    loaded,
    placeAt,
    reached,
    newSource,
    flush,
    finished,
  }
}
