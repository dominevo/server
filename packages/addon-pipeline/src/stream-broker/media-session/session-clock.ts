/** Time as the session sees it: a spec moves it by hand. */
export interface SessionClock {
  /** Monotonic ms. */
  now(): number
  /** Epoch ms, for the moment a picture was taken. */
  wallNow(): number
  /** Runs once; the result cancels it. */
  after(ms: number, run: () => void): () => void
}

export const systemClock: SessionClock = {
  now: () => performance.now(),
  wallNow: () => Date.now(),
  after(ms, run) {
    const timer = setTimeout(run, ms)
    timer.unref()
    return () => clearTimeout(timer)
  },
}
