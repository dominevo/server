/** Everything a run waits on by time, and what cuts the wait short. */
import type { TimerHandle } from '../hold.js'
import type { AutomationClock } from './host.js'

/** One run, as the things that pause it see it. */
export interface RunToken {
  aborted: boolean
  /** What cuts short whatever the run is paused on; several at once inside a `parallel`. */
  readonly wakes: Set<() => void>
}

export class Pauses {
  /** The runs paused on a condition, each with the devices whose report wakes it (null = any). */
  private readonly waiting = new Map<() => void, readonly number[] | null>()
  private readonly triggerTimers = new Set<TimerHandle>()
  private stopped = false

  constructor(
    private readonly clock: AutomationClock,
    private readonly reconcileMs: number,
  ) {}

  /** A pause of a run: over at `ms`, or when the run is cut short. */
  sleep(ms: number, token: RunToken): Promise<void> {
    return this.pause(ms, token)
  }

  /** Over at a report of one of `deviceIds`, at the reconcile tick, when the run is cut short, or at `ms`. */
  untilReport(ms: number, token: RunToken, deviceIds: readonly number[] | null): Promise<void> {
    return this.pause(Math.min(ms, this.reconcileMs), token, deviceIds)
  }

  /** A pause that belongs to no run. After the stop it never resolves, so nobody goes on. */
  untilStopped(ms: number): Promise<void> {
    return new Promise((resolve) => {
      if (this.stopped) return
      const timer = this.clock.setTimeout(() => {
        this.triggerTimers.delete(timer)
        resolve()
      }, ms)
      this.triggerTimers.add(timer)
    })
  }

  deviceReported(deviceId: unknown): void {
    for (const [wake, deviceIds] of this.waiting) {
      if (deviceIds === null || (typeof deviceId === 'number' && deviceIds.includes(deviceId))) {
        wake()
      }
    }
  }

  wakeAll(): void {
    for (const wake of this.waiting.keys()) wake()
  }

  /** Cut a run short: it stops at its next step, and wakes from what it is paused on. */
  abort(token: RunToken): void {
    token.aborted = true
    for (const wake of token.wakes) wake()
  }

  /** From here on no pause arms a timer. */
  stop(): void {
    this.stopped = true
    for (const timer of this.triggerTimers) this.clock.clearTimeout(timer)
    this.triggerTimers.clear()
  }

  private pause(ms: number, token: RunToken, deviceIds?: readonly number[] | null): Promise<void> {
    if (this.stopped) return Promise.resolve()
    return new Promise((resolve) => {
      const done = (): void => {
        this.clock.clearTimeout(timer)
        this.waiting.delete(done)
        token.wakes.delete(done)
        resolve()
      }
      const timer = this.clock.setTimeout(done, ms)
      if (deviceIds !== undefined) this.waiting.set(done, deviceIds)
      token.wakes.add(done)
    })
  }
}
