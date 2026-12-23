/**
 * media-sleep-hold — who holds the sleep timer. A player is rebuilt for every episode, so the
 * timer lives outside it, tied to the title it was set on: the next episode takes a clock timer
 * over (the person asked to stop in 30 minutes, not in this episode), and leaving the player any
 * other way drops it. Pure rules, plus the one holder the players share.
 */
import { SLEEP_OFF, type SleepTimer } from './media-sleep-timer.js'

export interface SleepHold {
  readonly timer: SleepTimer
  /** The title playing when the timer was set or handed over; `null` while none is held. */
  readonly itemId: string | null
}

export const NO_HOLD: SleepHold = { timer: SLEEP_OFF, itemId: null }

/** The timer the player of `itemId` runs under: the held one when it is its own, else none. */
export function timerFor(hold: SleepHold, itemId: string): SleepTimer {
  return hold.itemId === itemId ? hold.timer : SLEEP_OFF
}

export function holdTimer(itemId: string, timer: SleepTimer): SleepHold {
  return timer.kind === 'off' ? NO_HOLD : { timer, itemId }
}

/**
 * The next episode starts: a clock timer goes with it. "The end of this episode" was about the
 * one that just played, so it does not.
 */
export function handOver(hold: SleepHold, fromItemId: string, toItemId: string): SleepHold {
  if (hold.itemId !== fromItemId) return hold
  return hold.timer.kind === 'at' ? { timer: hold.timer, itemId: toItemId } : NO_HOLD
}

/** The player of `itemId` closed: its timer goes, unless it was handed to another title. */
export function releaseHold(hold: SleepHold, itemId: string): SleepHold {
  return hold.itemId === itemId ? NO_HOLD : hold
}

type Listener = () => void

let current: SleepHold = NO_HOLD
const listeners = new Set<Listener>()

function put(next: SleepHold): void {
  if (next === current) return
  current = next
  for (const listener of listeners) listener()
}

/** The holder the players share. */
export const sleepHold = {
  get: (): SleepHold => current,
  subscribe: (listener: Listener): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  set: (itemId: string, timer: SleepTimer): void => put(holdTimer(itemId, timer)),
  handOver: (fromItemId: string, toItemId: string): void =>
    put(handOver(current, fromItemId, toItemId)),
  release: (itemId: string): void => put(releaseHold(current, itemId)),
}
