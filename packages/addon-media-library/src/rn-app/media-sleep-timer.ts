/**
 * media-sleep-timer — "stop playing after a while", for this playback only. Pure.
 *
 * A timer is either a moment on the clock (30 or 60 minutes from when it was set) or "the end of
 * this episode", which is not a time: it stops the next episode from starting by itself.
 */

export type SleepChoice = 'off' | 'end' | '30' | '60'

export type SleepTimer =
  | { readonly kind: 'off' }
  | { readonly kind: 'end' }
  | { readonly kind: 'at'; readonly atMs: number }

export const SLEEP_OFF: SleepTimer = { kind: 'off' }

const MINUTE_MS = 60_000
const MINUTES: Readonly<Record<'30' | '60', number>> = { '30': 30, '60': 60 }

export function startSleep(choice: SleepChoice, nowMs: number): SleepTimer {
  if (choice === 'off') return SLEEP_OFF
  if (choice === 'end') return { kind: 'end' }
  return { kind: 'at', atMs: nowMs + MINUTES[choice] * MINUTE_MS }
}

/** True once a clock timer has run out. */
export function sleepDue(timer: SleepTimer, nowMs: number): boolean {
  return timer.kind === 'at' && nowMs >= timer.atMs
}

/** True when the next episode must not start by itself. */
export function sleepStopsAtEnd(timer: SleepTimer): boolean {
  return timer.kind === 'end'
}

/** Whole minutes left on a clock timer, rounded up; `null` for off and for "end of this episode". */
export function sleepMinutesLeft(timer: SleepTimer, nowMs: number): number | null {
  if (timer.kind !== 'at') return null
  return Math.max(0, Math.ceil((timer.atMs - nowMs) / MINUTE_MS))
}

/** The choices the sheet offers; "end of this episode" only where a next episode could start. */
export function sleepChoices(hasNext: boolean): readonly SleepChoice[] {
  return hasNext ? ['off', 'end', '30', '60'] : ['off', '30', '60']
}

/** The choice a running timer was set with (the sheet's selected row); a clock timer names none. */
export function sleepChoiceOf(timer: SleepTimer): SleepChoice | null {
  if (timer.kind === 'off') return 'off'
  return timer.kind === 'end' ? 'end' : null
}
