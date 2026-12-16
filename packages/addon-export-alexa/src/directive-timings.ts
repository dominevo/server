/**
 * Per-request latency collector for one Alexa directive. The HTTP layer creates one, the
 * adapters time the hops that may add latency (the device command, the state read-back),
 * and the `alexa directive: answered` line reports them. Measurement only.
 */

/** Monotonic milliseconds; injected so a spec drives time without sleeping. */
export type DirectiveClock = () => number

/** The hops an adapter may time inside a directive. */
export type TimedHop = 'mutateMs' | 'reportMs'

/** What was measured so far, in whole milliseconds. */
export interface DirectiveTimings {
  readonly mutateMs?: number
  readonly reportMs?: number
}

export interface DirectiveTimer {
  readonly now: DirectiveClock
  /** Runs `run`, adds its duration to `hop` (also when it throws), returns its result. */
  readonly time: <T>(hop: TimedHop, run: () => Promise<T>) => Promise<T>
  readonly snapshot: () => DirectiveTimings
}

export const defaultDirectiveClock: DirectiveClock = () => performance.now()

export function elapsedMs(clock: DirectiveClock, since: number): number {
  return Math.round(clock() - since)
}

export function createDirectiveTimer(now: DirectiveClock = defaultDirectiveClock): DirectiveTimer {
  const spent = new Map<TimedHop, number>()
  return {
    now,
    time: async (hop, run) => {
      const start = now()
      try {
        return await run()
      } finally {
        spent.set(hop, (spent.get(hop) ?? 0) + (now() - start))
      }
    },
    snapshot: () => {
      const mutate = spent.get('mutateMs')
      const report = spent.get('reportMs')
      return {
        ...(mutate !== undefined ? { mutateMs: Math.round(mutate) } : {}),
        ...(report !== undefined ? { reportMs: Math.round(report) } : {}),
      }
    },
  }
}
