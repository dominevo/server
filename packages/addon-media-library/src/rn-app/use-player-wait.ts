/**
 * use-player-wait — the player's wait for the file on the screen and in the log: `waiting` while the
 * picture should run and does not, `onExceeded` once that lasted too long.
 *
 * Every step of a wait is logged with its cause, whether the file had loaded, the position and how long
 * it lasted. The viewer sends only warnings of this app to the hub, so a wait that lasts, one that ended
 * with the person closing or pausing it and one given up are warnings; the start and the end of an
 * ordinary short one stay on the device.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { logger } from '@dominevo/viewer-kit'
import {
  createPlayerWait,
  WAIT_LONG_MS,
  type PlayerWait,
  type WaitEvent,
} from './media-player-wait.js'
import { useLatest } from './use-latest.js'
import { useForeground } from './use-title-progress.js'

const TICK_MS = 250
/** A timer that comes later than this did not run: the app slept, the picture did not wait. */
const TICK_MAX_MS = 1_000

export interface PlayerWaitOptions {
  readonly itemId: string
  /** What the player was given; a new object is a new load. `null`: nothing to wait for. */
  readonly source: { readonly startPosition?: number } | null
  /** The picture should be moving: not paused, not over. */
  readonly running: boolean
  readonly positionMs: () => number
  /** A new source is on its way: what the last one reported is over. */
  readonly onOpened: (startMs: number) => void
  /** The wait lasted too long. */
  readonly onExceeded: () => void
}

export interface PlayerWaitState {
  readonly waiting: boolean
  readonly onBuffer: (data: { readonly isBuffering: boolean }) => void
  /** What the player tells of its loads, positions and jumps; the same object for the whole visit. */
  readonly picture: Pick<PlayerWait, 'loaded' | 'isLoaded' | 'moved' | 'startsAt' | 'sought'>
}

export function usePlayerWait({
  itemId,
  source,
  running,
  positionMs,
  onOpened,
  onExceeded,
}: PlayerWaitOptions): PlayerWaitState {
  const [waiting, setWaiting] = useState(false)
  // Out of sight the system may hold the picture: that is not a wait.
  const foreground = useForeground()
  const onEvent = useLatest((event: WaitEvent): void => {
    const { kind, ...facts } = event
    setWaiting(kind === 'started' || kind === 'lasts')
    const data = { itemId, positionMs: Math.round(positionMs()), ...facts }
    if (event.kind === 'started') logger.info('media', 'playback wait started', data)
    else if (event.kind === 'lasts') logger.warn('media', 'playback wait lasts', data)
    else if (event.kind === 'ended') {
      const ordinary = event.by === 'running' && event.elapsedMs < WAIT_LONG_MS
      logger[ordinary ? 'info' : 'warn']('media', 'playback wait ended', data)
    } else {
      logger.warn('media', 'playback wait given up', data)
      onExceeded()
    }
  })
  const wait = useMemo(() => createPlayerWait(onEvent), [onEvent])
  const active = source !== null && running && foreground
  const opened = useLatest(onOpened)
  useEffect(() => {
    if (source === null) return
    const startMs = source.startPosition ?? 0
    wait.opened(startMs)
    opened(startMs)
  }, [source, wait, opened])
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
  return { waiting, onBuffer, picture: wait }
}
