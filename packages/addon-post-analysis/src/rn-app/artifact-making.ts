/**
 * artifact-making — how long the app waits for a file the hub is still making (planning#1754): when it asks again
 * and when it stops. The hub says until when; that moment is used only when this device's clock makes sense of it,
 * and never past `LONGEST_WAIT_MS`. Pure: the timers are `use-artifact-checks`.
 */
import type { ArtifactAnswer, ArtifactCheck } from './artifact-files.js'

/** The pause between two reads; never under a second. */
export const ASK_AGAIN_MS = 2_000
export const SHORTEST_PAUSE_MS = 1_000
/** The longest wait, whatever the hub promises and whatever the clock says. */
export const LONGEST_WAIT_MS = 5 * 60_000

/** One wait, in `uptime` milliseconds (a clock that only goes forward). */
export interface MakingWait {
  readonly startedAt: number
  readonly deadline: number
  readonly nextAt: number
}

export interface MakingClock {
  readonly uptime: number
  /** The date of this device, which may be wrong. */
  readonly now: number
}

export interface MakingStep {
  readonly check: ArtifactCheck
  /** The wait that goes on; absent when the answer is final. */
  readonly wait?: MakingWait
}

function waitOn(startedAt: number, deadline: number, uptime: number): MakingStep {
  // The last read falls on the deadline: what was ready in the last moment is not missed.
  const pause = Math.max(SHORTEST_PAUSE_MS, Math.min(ASK_AGAIN_MS, deadline - uptime))
  return { check: { state: 'making' }, wait: { startedAt, deadline, nextAt: uptime + pause } }
}

/** What one answer means after the `wait` it belongs to. */
export function stepOf(
  wait: MakingWait | undefined,
  answer: ArtifactAnswer,
  clock: MakingClock,
): MakingStep {
  if (answer.state === 'found')
    return { check: wait === undefined ? answer : { ...answer, late: true } }
  if (answer.state === 'absent') return { check: answer }
  if (answer.state === 'failed') {
    if (wait === undefined || clock.uptime >= wait.deadline) return { check: answer }
    return waitOn(wait.startedAt, wait.deadline, clock.uptime)
  }
  const startedAt = wait?.startedAt ?? clock.uptime
  const longest = startedAt + LONGEST_WAIT_MS
  // Nobody said that it will never come: a file that can be asked for again, not one that is gone.
  if (clock.uptime >= longest) return { check: { state: 'failed' } }
  // The hub never says "still being made" after its own moment: a device that is past it, or far before, has a wrong clock.
  const left = answer.giveUpAtMs - clock.now
  const deadline =
    left > 0 && left <= LONGEST_WAIT_MS ? Math.min(clock.uptime + left, longest) : longest
  return waitOn(startedAt, deadline, clock.uptime)
}
