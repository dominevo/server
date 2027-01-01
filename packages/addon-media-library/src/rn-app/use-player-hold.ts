/**
 * use-player-hold — a finger held on a side of the picture: the target moves while it is held and
 * the film is sought once, on release. The arithmetic is pure (`media-player-gestures`).
 *
 * A hold has an owner, the player: it ends where the film is, with nothing sought and no clock
 * left, when the owner says no (no picture to control, locked, a wide window), when another title
 * plays, when another page covers the player, when the app goes out of sight and when the player
 * goes away.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Platform } from 'react-native'
import { useIsFocused } from '@react-navigation/native'
import { bindForeground } from './media-foreground.js'
import {
  HOLD_TICK_MS,
  holdSteps,
  holdTarget,
  type SeekablePlace,
  type SeekDirection,
} from './media-player-gestures.js'

export interface PlayerHold {
  readonly direction: SeekDirection
  readonly startMs: number
  readonly targetMs: number
}

export interface PlayerHoldOptions {
  /** Where the film is now, and how long it is (0 while unknown); `null` while nothing can be sought. */
  readonly place: () => SeekablePlace | null
  /** The finger left: go there. Not called when the target never moved. */
  readonly onRelease: (targetMs: number) => void
  /** The owner's word: while it is no, none begins and the one in progress ends where the film is. */
  readonly allowed: boolean
  /** The title that plays: a hold does not outlive it. */
  readonly owner: string
  /** A hold is over, by the finger or by its owner; `sought` when the film was sent somewhere. */
  readonly onEnded?: (sought: boolean) => void
}

export interface PlayerHoldHandle {
  readonly hold: PlayerHold | null
  /** The hold in progress, for a callback that must not wait for a render. */
  readonly current: () => PlayerHold | null
  readonly begin: (direction: SeekDirection) => boolean
  /** `commit` false: the finger was taken away, the film stays where it is. */
  readonly release: (commit: boolean) => void
}

export function usePlayerHold(options: PlayerHoldOptions): PlayerHoldHandle {
  const focused = useIsFocused()
  const allowed = options.allowed && focused
  const latest = useRef({ ...options, allowed })
  latest.current = { ...options, allowed }
  const [hold, setHold] = useState<PlayerHold | null>(null)
  const held = useRef<PlayerHold | null>(null)
  const timer = useRef<ReturnType<typeof setInterval> | null>(null)

  const stop = useCallback((): void => {
    if (timer.current !== null) clearInterval(timer.current)
    timer.current = null
  }, [])

  const put = useCallback((next: PlayerHold | null): void => {
    held.current = next
    setHold(next)
  }, [])

  const begin = useCallback(
    (direction: SeekDirection): boolean => {
      if (!latest.current.allowed) return false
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

  /** Ends the hold in progress, if any, and tells `ended` whether the film was sent somewhere. */
  const end = useCallback(
    (commit: boolean, ended: PlayerHoldOptions['onEnded']): void => {
      const was = held.current
      stop()
      if (was === null) return
      put(null)
      const sought = commit && was.targetMs !== was.startMs
      if (sought) latest.current.onRelease(was.targetMs)
      ended?.(sought)
    },
    [put, stop],
  )
  const release = useCallback((commit: boolean): void => end(commit, latest.current.onEnded), [end])

  useEffect(() => {
    if (!allowed) release(false)
  }, [allowed, release])

  // Another title, or no player at all: the one the hold was of is told, not the one that follows.
  const { owner } = options
  useEffect(() => {
    const ended = latest.current.onEnded
    return () => end(false, ended)
  }, [owner, end])

  useEffect(
    () =>
      bindForeground(
        {
          appState: AppState,
          document: Platform.OS === 'web' && typeof document !== 'undefined' ? document : null,
        },
        (front) => {
          if (!front) release(false)
        },
      ),
    [release],
  )

  const current = useCallback((): PlayerHold | null => held.current, [])
  return { hold, current, begin, release }
}
