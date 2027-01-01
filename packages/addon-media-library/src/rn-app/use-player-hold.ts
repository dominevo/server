/**
 * use-player-hold — a finger held on a side of the picture: the target moves while it is held and
 * the film is sought once, on release. The arithmetic is pure (`media-player-gestures`).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { HOLD_TICK_MS, holdSteps, holdTarget, type SeekDirection } from './media-player-gestures.js'

export interface PlayerHold {
  readonly direction: SeekDirection
  readonly startMs: number
  readonly targetMs: number
}

export interface PlayerHoldOptions {
  /** Where the film is now, and how long it is (0 while unknown); `null` while nothing can be sought. */
  readonly place: () => { readonly positionMs: number; readonly durationMs: number } | null
  /** The finger left: go there. Not called when the target never moved. */
  readonly onRelease: (targetMs: number) => void
}

export interface PlayerHoldHandle {
  readonly hold: PlayerHold | null
  readonly begin: (direction: SeekDirection) => boolean
  /** `commit` false: the finger was taken away, the film stays where it is. */
  readonly release: (commit: boolean) => void
}

export function usePlayerHold(options: PlayerHoldOptions): PlayerHoldHandle {
  const latest = useRef(options)
  latest.current = options
  const [hold, setHold] = useState<PlayerHold | null>(null)
  const current = useRef<PlayerHold | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  const stop = useCallback((): void => {
    if (timer.current !== null) clearInterval(timer.current)
    timer.current = null
  }, [])
  useEffect(() => stop, [stop])

  const put = useCallback((next: PlayerHold | null): void => {
    current.current = next
    setHold(next)
  }, [])

  const begin = useCallback(
    (direction: SeekDirection): boolean => {
      const place = latest.current.place()
      if (place === null) return false
      const { positionMs: startMs, durationMs } = place
      const at = (steps: number): PlayerHold => ({
        direction,
        startMs,
        targetMs: holdTarget({ startMs, direction, steps, durationMs }),
      })
      const began = Date.now()
      stop()
      put(at(holdSteps(0)))
      timer.current = setInterval(() => put(at(holdSteps(Date.now() - began))), HOLD_TICK_MS)
      return true
    },
    [put, stop],
  )

  const release = useCallback(
    (commit: boolean): void => {
      const held = current.current
      stop()
      put(null)
      if (commit && held !== null && held.targetMs !== held.startMs) {
        latest.current.onRelease(held.targetMs)
      }
    },
    [put, stop],
  )

  return { hold, begin, release }
}
