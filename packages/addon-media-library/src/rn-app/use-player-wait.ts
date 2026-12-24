/**
 * use-player-wait — the player's wait for the file on the screen and in the log: `waiting` while the
 * picture should run and does not, `exceeded` once that lasted too long. One line is logged when a
 * wait starts, ends and is given up, with the position and how long it lasted.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { logger } from '@dominevo/viewer-kit'
import { createPlayerWait, type PlayerWait, type WaitEvent } from './media-player-wait.js'
import { useLatest } from './use-latest.js'
import { useForeground } from './use-title-progress.js'

const TICK_MS = 250
/** A timer that comes later than this did not run: the app slept, the picture did not wait. */
const TICK_MAX_MS = 1_000

export interface PlayerWaitOptions {
  readonly itemId: string
  /** What the player was given; a new object is a new load. `null`: nothing to wait for. */
  readonly source: object | null
  /** The picture should be moving: not paused, not over. */
  readonly running: boolean
  readonly positionMs: () => number
  /** The wait lasted too long. */
  readonly onExceeded: () => void
}

export interface PlayerWaitState {
  readonly waiting: boolean
  readonly onBuffer: (data: { readonly isBuffering: boolean }) => void
  readonly moved: PlayerWait['moved']
  readonly jumped: PlayerWait['jumped']
}

export function usePlayerWait({
  itemId,
  source,
  running,
  positionMs,
  onExceeded,
}: PlayerWaitOptions): PlayerWaitState {
  const [waiting, setWaiting] = useState(false)
  // Out of sight the system may hold the picture: that is not a wait.
  const foreground = useForeground()
  const onEvent = useLatest((event: WaitEvent): void => {
    setWaiting(event.kind === 'started')
    const at = { itemId, positionMs: Math.round(positionMs()) }
    if (event.kind === 'started')
      logger.info('media', 'playback wait started', { ...at, cause: event.cause, elapsedMs: 0 })
    else if (event.kind === 'ended')
      logger.info('media', 'playback wait ended', {
        ...at,
        by: event.by,
        elapsedMs: event.elapsedMs,
      })
    else {
      logger.warn('media', 'playback wait given up', { ...at, elapsedMs: event.elapsedMs })
      onExceeded()
    }
  })
  const wait = useMemo(() => createPlayerWait(onEvent), [onEvent])
  const active = source !== null && running && foreground
  useEffect(() => {
    if (source !== null) wait.opened()
  }, [source, wait])
  useEffect(() => {
    if (!active) return
    let last = Date.now()
    const timer = setInterval(() => {
      const now = Date.now()
      wait.tick(Math.min(Math.max(0, now - last), TICK_MAX_MS))
      last = now
    }, TICK_MS)
    return () => {
      clearInterval(timer)
      wait.rest()
    }
  }, [active, wait])
  const onBuffer = useCallback(
    (data: { readonly isBuffering: boolean }): void => wait.buffering(data.isBuffering),
    [wait],
  )
  return { waiting, onBuffer, moved: wait.moved, jumped: wait.jumped }
}
