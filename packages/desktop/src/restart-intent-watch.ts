/**
 * Tells the shell the moment the node drops its restart-intent marker.
 *
 * The marker is written synchronously before the node's own SIGTERM, so it is the earliest signal the
 * shell can see that does not depend on the child's stdout (a blocked child never flushes it). An
 * `fs.watch` on the server-root directory reacts at once; a cheap stat poll covers platforms and
 * directories where the watch is unreliable or the directory did not exist yet. Reports the
 * absent-to-present transition once per appearance. Effects are injected so it is unit-testable.
 */

export const RESTART_INTENT_POLL_MS = 2_000

/** A poll this much later than due means the main thread was stalled (a modal dialog, a sync call). */
export const TIMER_DRIFT_LOG_MS = 30_000

export interface RestartIntentWatchDeps {
  readonly markerExists: () => boolean
  /** Start a directory watch; returns a closer, or null when it cannot be started. */
  readonly watchDir: (onChange: () => void) => (() => void) | null
  readonly onAppear: () => void
  readonly pollMs?: number
  /** Told when the poll fires over {@link TIMER_DRIFT_LOG_MS} late: the main thread was blocked. */
  readonly log?: (line: string) => void
  readonly now?: () => number
}

export interface RestartIntentWatch {
  stop(): void
}

export function startRestartIntentWatch(deps: RestartIntentWatchDeps): RestartIntentWatch {
  let present = false
  const check = (): void => {
    let now = false
    try {
      now = deps.markerExists()
    } catch {
      now = false
    }
    if (now && !present) {
      present = true
      deps.onAppear()
    } else if (!now) {
      present = false
    }
  }
  const now = deps.now ?? Date.now
  const pollMs = deps.pollMs ?? RESTART_INTENT_POLL_MS
  let lastTick = now()
  const tick = (): void => {
    const t = now()
    const late = t - lastTick - pollMs
    lastTick = t
    if (late > TIMER_DRIFT_LOG_MS) {
      deps.log?.(
        `[main] timers fired ${Math.round(late / 1000)}s late: the shell main thread was blocked`,
      )
    }
    check()
  }
  const closer = deps.watchDir(check)
  const poll = setInterval(tick, pollMs)
  poll.unref()
  return {
    stop() {
      clearInterval(poll)
      closer?.()
    },
  }
}
