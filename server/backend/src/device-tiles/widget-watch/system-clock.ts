import type { WatchClock } from './widget-watch.js'

/** The real clock and timers. A timer never holds the process open: shutdown does not wait for a widget. */
export const systemWatchClock: WatchClock = {
  now: () => Date.now(),
  schedule: (fn, ms) => {
    const timer = setTimeout(fn, ms)
    timer.unref()
    return () => clearTimeout(timer)
  },
}
