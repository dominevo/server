/**
 * use-player-sleep — the sleep timer of one player: the timer held for its title, how to set it,
 * and the one moment it runs out. A clock timer fires once, by the clock, whether the picture is
 * moving or not; the player decides what "stop" means then (nothing, if it is already paused).
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { sleepHold, timerFor } from './media-sleep-hold.js'
import { SLEEP_OFF, sleepDue, type SleepTimer } from './media-sleep-timer.js'

export interface PlayerSleepOptions {
  readonly itemId: string
  /** Moves as the picture plays: the timer is also checked then (a parked app runs no clock). */
  readonly positionMs: number
  /** The clock timer ran out. Called once; the timer is already off. */
  readonly onDue: () => void
}

export interface PlayerSleep {
  readonly timer: SleepTimer
  readonly set: (timer: SleepTimer) => void
  /** The next episode takes the timer over. */
  readonly handOver: (toItemId: string) => void
}

export function usePlayerSleep({ itemId, positionMs, onDue }: PlayerSleepOptions): PlayerSleep {
  const hold = useSyncExternalStore(sleepHold.subscribe, sleepHold.get, sleepHold.get)
  const timer = timerFor(hold, itemId)
  const latest = useRef(onDue)
  latest.current = onDue

  const fire = useCallback((): void => {
    if (!sleepDue(timerFor(sleepHold.get(), itemId), Date.now())) return
    sleepHold.set(itemId, SLEEP_OFF)
    latest.current()
  }, [itemId])

  useEffect(() => {
    if (timer.kind !== 'at') return
    const id = setTimeout(fire, Math.max(0, timer.atMs - Date.now()))
    return () => clearTimeout(id)
  }, [timer, fire])
  useEffect(() => {
    fire()
  }, [fire, positionMs])

  // Leaving the player drops its timer, unless the next episode took it.
  useEffect(() => () => sleepHold.release(itemId), [itemId])

  const set = useCallback((next: SleepTimer): void => sleepHold.set(itemId, next), [itemId])
  const handOver = useCallback(
    (toItemId: string): void => sleepHold.handOver(itemId, toItemId),
    [itemId],
  )
  return { timer, set, handOver }
}
